import {randomUUID} from 'node:crypto';
import {registerCommand,executeCommand,type CommandContext} from '../commands.ts';
import {check,ruleError} from '../errors.ts';
import type {Db} from '../db.ts';
import {returnPreview,type SoldSale,type ReturnPreview} from '../../src/features/sales/returns.ts';
import {allocateCents} from '../../src/features/shared/rules.ts';
import {applyRefundEffects} from './operacao.ts';
import {loadCatalog,loadPromotions} from '../modules/p1/repo.ts';
import {activePromotions,promotionDiscounts} from '../../src/features/promotions/promotions.ts';
import {estornarComissao} from './diferenciais.ts';
import {reverseTechnician} from '../modules/servicos/lucro.ts';
import {depositMethods,orderOfSale,restockFromOrder} from '../modules/servicos/repo.ts';

type Method='dinheiro'|'credito'|'debito'|'pix'|'fiado';
type Payment={method:Method,amount:number};
type Stored={id:string,amount:number,lines:ReturnPreview['lines'],payments:Payment[]};
export function listReturns(db:Db,saleId:string):Stored[]{
 return db.prepare('SELECT * FROM sale_returns WHERE sale_id=? ORDER BY created_at,id').all(saleId).map(r=>({id:String(r.id),amount:Number(r.amount),lines:JSON.parse(String(r.lines)),payments:JSON.parse(String(r.payments))}));
}
export function previewReturn(db:Db,saleId:string,lines:{itemId:string,qty:number,restock?:boolean}[]){
 const sale=db.prepare('SELECT * FROM sales WHERE id=?').get(saleId);check(sale,'Venda não encontrada');
 const prior=listReturns(db,saleId);
 const sold:SoldSale={id:saleId,status:db.prepare('SELECT 1 FROM sale_cancellations WHERE sale_id=?').get(saleId)?'cancelada':'paga',discount:Number(sale.discount),total:Number(sale.total),returns:prior,items:db.prepare('SELECT * FROM sale_items WHERE sale_id=? ORDER BY line').all(saleId).map(i=>({id:String(i.line),sku:String(i.product_id),name:String(i.name),unit:i.unit_snapshot==='kg'?'kg':'un',qty:Number(i.qty),total:Number(i.total)}))};
 const original=db.prepare('SELECT method,amount FROM sale_payments WHERE sale_id=? ORDER BY line').all(saleId).flatMap(p=>p.method==='adiantamento'?depositMethods(db,saleId):[p]);

 let p:ReturnPreview;try{p=returnPreview(sold,lines);}catch(e){throw ruleError((e as Error).message);}
 let change=Number(sale.change);const totals=new Map<Method,number>();
 for(const r of original){const m=r.method as Method;const a=Number(r.amount);const off=m==='dinheiro'?Math.min(change,a):0;change-=off;totals.set(m,(totals.get(m)??0)+a-off);}
 for(const r of prior)for(const x of r.payments)totals.set(x.method,(totals.get(x.method)??0)-x.amount);
 const methods=[...totals.keys()];const parts=allocateCents(methods.map(m=>totals.get(m)!),p.amount);
 const payments=methods.map((method,i)=>({method,amount:parts[i]})).filter(x=>x.amount>0);
 const debtAmount=payments.find(x=>x.method==='fiado')?.amount??0;
 if(debtAmount){const debt=db.prepare("SELECT f.*,COALESCE((SELECT SUM(amount) FROM fin_settlements WHERE account_id=f.id),0) paid FROM fin_accounts f WHERE request_id=?").get('fiado:'+saleId);check(debt&&!debt.cancelled&&Number(debt.amount)-Number(debt.paid)>=debtAmount,'Fiado já recebido: confira e regularize o estorno financeiro antes de devolver');}
 return {...p,payments};
}
function parse(v:unknown){const d=(v??{}) as Record<string,unknown>;check(typeof d.saleId==='string'&&d.saleId.length<=64,'Venda inválida');check(typeof d.reason==='string'&&d.reason.trim().length>=3&&d.reason.length<=500,'Informe o motivo');check(Array.isArray(d.lines)&&d.lines.length>0&&d.lines.length<=500,'Selecione itens');const lines=d.lines.map(r=>{check(r&&typeof r.itemId==='string'&&Number.isSafeInteger(r.qty)&&r.qty>0,'Item inválido');return {itemId:r.itemId as string,qty:r.qty as number,restock:r.restock===true}});return {saleId:d.saleId,reason:d.reason.trim(),lines,confirmed:d.confirmed===true,expectedAmount:typeof d.expectedAmount==='number'?d.expectedAmount:undefined};}
export function runReturn(ctx:CommandContext,d:ReturnType<typeof parse>){
 const {db,user,now,commandId}=ctx;const p=previewReturn(db,d.saleId,d.lines);
 check(d.confirmed||p.payments.every(x=>x.method==='dinheiro'||x.method==='fiado'),'Confirme o estorno externo no banco ou maquininha');
 if(d.expectedAmount!==undefined)check(d.expectedAmount===p.amount,'Valor da devolução mudou; calcule novamente');
 const prior=listReturns(db,d.saleId);
 for(const [i,x] of p.payments.entries()){
  if(x.method==='fiado'){
   const a=db.prepare("SELECT id,amount FROM fin_accounts WHERE request_id=?").get('fiado:'+d.saleId)!;
   const left=Number(a.amount)-x.amount;
   if(left===0)db.prepare("UPDATE fin_accounts SET cancelled=1,cancel_reason=? WHERE id=?").run(d.reason,a.id);
   else db.prepare('UPDATE fin_accounts SET amount=? WHERE id=?').run(left,a.id);
  }else applyRefundEffects(ctx,{id:commandId+':'+i,saleId:d.saleId,method:x.method,amount:x.amount,reason:d.reason});
 }
 // Aloca a devolução na ordem dos lotes originais; itens sem reposição também consomem sua parcela.
 const orderId=orderOfSale(db,d.saleId),ordered=new Set(orderId?(JSON.parse(String(db.prepare('SELECT items FROM service_orders WHERE id=?').get(orderId)!.items)) as {productId:string}[]).map(i=>i.productId):[]);
 for(const line of p.lines){
   if(!line.restock||db.prepare('SELECT 1 FROM products WHERE id=? AND is_service=1').get(line.sku))continue;
   if(orderId&&ordered.has(line.sku)){restockFromOrder(db,{orderId,sku:line.sku,qty:line.qty,id:commandId,reason:d.reason,now,userId:user.id});continue;}
   let skip=prior.flatMap(r=>r.lines).filter(x=>x.itemId===line.itemId).reduce((n,x)=>n+x.qty,0),left=line.qty;
   const moves=db.prepare("SELECT * FROM stock_moves WHERE ref=? AND sku=? AND kind='venda' ORDER BY at,rowid").all(d.saleId,line.sku);
   const insert=db.prepare("INSERT INTO stock_moves(id,sku,kind,qty,unit_cost,lot_id,reason,ref,at,user_id) VALUES(?,?,'devolucao_cliente',?,?,?,?,?,?,?)");
   for(const m of moves){const qty=-Number(m.qty),used=Math.min(skip,qty);skip-=used;const take=Math.min(left,qty-used);if(take>0){insert.run(commandId+':'+String(m.id),line.sku,take,Number(m.unit_cost),m.lot_id,d.reason,d.saleId,now,user.id);left-=take;}if(!left)break;}
   check(left===0,'Movimento original de estoque não encontrado; não é possível repor automaticamente');
 }
 reverseTechnician(db,d.saleId,commandId,p.lines.map(l=>({sku:l.sku,amount:l.amount})),now);
 if(p.amount)estornarComissao(db,{saleId:d.saleId,devolucaoId:commandId,devolvidoCents:p.amount,now});
 db.prepare('INSERT INTO sale_returns(id,sale_id,reason,user_id,created_at,amount,lines,payments) VALUES(?,?,?,?,?,?,?,?)').run(commandId,d.saleId,d.reason,user.id,now,p.amount,JSON.stringify(p.lines),JSON.stringify(p.payments));
 return {id:commandId,...p};
}
registerCommand({action:'sale.return',permission:'return',parse,run:runReturn,entity:d=>d.saleId,auditDetail:(d,r)=>({reason:d.reason,amount:r.amount})});

export function exchangeQuote(db:Db,saleId:string,lines:{itemId:string,qty:number,restock?:boolean}[],replacement:{sku:string,qty:number},now=Date.now()){
 const returned=previewReturn(db,saleId,lines);
 check(returned.payments.every(p=>p.method==='dinheiro'),'Troca com crédito direto disponível para devolução em dinheiro; demais formas exigem estorno externo separado');
 const product=loadCatalog(db,[replacement.sku]).find(p=>p.active);check(product,'Produto de troca indisponível');
 const q=replacement.qty;check(Number.isSafeInteger(q)&&q>0&&q<=1000000&&(product.unit==='kg'||q%1000===0),'Quantidade de troca inválida');
 const subtotal=Math.round(product.price*q/1000);const discount=promotionDiscounts([{sku:product.id,unit:product.unit,qty:product.unit==='kg'?q:q/1000,price:product.price}],activePromotions(loadPromotions(db),now)).discounts[0]??0;
 const total=subtotal-discount;check(total>0,'Produto de troca sem valor');return {returned,product,qty:q,total,discount,difference:total-returned.amount};
}
registerCommand({action:'sale.exchange',permission:'return',parse:v=>{const d=parse(v);const x=v as {replacement?:{sku?:unknown,qty?:unknown},difference?:unknown};check(typeof x.replacement?.sku==='string'&&Number.isSafeInteger(x.replacement.qty)&&Number.isSafeInteger(x.difference),'Informe a troca e a diferença conferida');return {...d,replacement:{sku:x.replacement.sku,qty:Number(x.replacement.qty)},difference:Number(x.difference)};},run:(ctx,d)=>{
 const q=exchangeQuote(ctx.db,d.saleId,d.lines,d.replacement,ctx.now);
 check(q.difference===d.difference&&d.confirmed,'Diferença mudou ou não foi confirmada');
 // Venda de reposição e devolução na MESMA transação SQLite. O caixa recebe apenas a diferença líquida.
 const newId=randomUUID();const newSale=executeCommand(ctx.db,ctx.user,{commandId:newId,action:'sale.finalize',data:{items:[{productId:q.product.id,name:q.product.name,unitPrice:q.product.price,qty:q.qty}],discount:q.discount,payments:[{method:'dinheiro',amount:q.total}]}},{now:ctx.now}).result as {id:string,number:number};
 const returned=runReturn(ctx,d);
 ctx.db.prepare('INSERT INTO sale_exchanges(return_id,new_sale_id,difference) VALUES(?,?,?)').run(returned.id,newSale.id,q.difference);
 return {returnId:returned.id,newSaleId:newSale.id,number:newSale.number,difference:q.difference};
},entity:d=>d.saleId,auditDetail:(d,r)=>({reason:d.reason,difference:r.difference,newSale:r.newSaleId})});
