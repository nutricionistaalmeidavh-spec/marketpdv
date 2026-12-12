import {registerCommand,type CommandContext} from '../commands.ts';
import {check,ruleError} from '../errors.ts';
import type {Db} from '../db.ts';
import {returnPreview,type SoldSale,type ReturnPreview} from '../../src/features/sales/returns.ts';
import {allocateCents} from '../../src/features/shared/rules.ts';
import {applyRefundEffects} from './operacao.ts';
import {estornarComissao} from './diferenciais.ts';

type Method='dinheiro'|'credito'|'debito'|'pix';
type Payment={method:Method,amount:number};
type Stored={id:string,amount:number,lines:ReturnPreview['lines'],payments:Payment[]};
export function listReturns(db:Db,saleId:string):Stored[]{
 return db.prepare('SELECT * FROM sale_returns WHERE sale_id=? ORDER BY created_at,id').all(saleId).map(r=>({id:String(r.id),amount:Number(r.amount),lines:JSON.parse(String(r.lines)),payments:JSON.parse(String(r.payments))}));
}
export function previewReturn(db:Db,saleId:string,lines:{itemId:string,qty:number,restock?:boolean}[]){
 const sale=db.prepare('SELECT * FROM sales WHERE id=?').get(saleId);check(sale,'Venda não encontrada');
 const prior=listReturns(db,saleId);
 const sold:SoldSale={id:saleId,status:db.prepare('SELECT 1 FROM sale_cancellations WHERE sale_id=?').get(saleId)?'cancelada':'paga',discount:Number(sale.discount),total:Number(sale.total),returns:prior,items:db.prepare('SELECT * FROM sale_items WHERE sale_id=? ORDER BY line').all(saleId).map(i=>({id:String(i.line),sku:String(i.product_id),name:String(i.name),unit:i.unit_snapshot==='kg'?'kg':'un',qty:Number(i.qty),total:Number(i.total)}))};
 const original=db.prepare('SELECT method,amount FROM sale_payments WHERE sale_id=? ORDER BY line').all(saleId);
 check(!original.some(p=>p.method==='fiado'),'Devolução parcial de fiado exige ajuste financeiro específico');
 let p:ReturnPreview;try{p=returnPreview(sold,lines);}catch(e){throw ruleError((e as Error).message);}
 let change=Number(sale.change);const totals=new Map<Method,number>();
 for(const r of original){const m=r.method as Method;const a=Number(r.amount);const off=m==='dinheiro'?Math.min(change,a):0;change-=off;totals.set(m,(totals.get(m)??0)+a-off);}
 for(const r of prior)for(const x of r.payments)totals.set(x.method,(totals.get(x.method)??0)-x.amount);
 const methods=[...totals.keys()];const parts=allocateCents(methods.map(m=>totals.get(m)!),p.amount);
 return {...p,payments:methods.map((method,i)=>({method,amount:parts[i]})).filter(x=>x.amount>0)};
}
function parse(v:unknown){const d=(v??{}) as Record<string,unknown>;check(typeof d.saleId==='string'&&d.saleId.length<=64,'Venda inválida');check(typeof d.reason==='string'&&d.reason.trim().length>=3&&d.reason.length<=500,'Informe o motivo');check(Array.isArray(d.lines)&&d.lines.length>0&&d.lines.length<=500,'Selecione itens');const lines=d.lines.map(r=>{check(r&&typeof r.itemId==='string'&&Number.isSafeInteger(r.qty)&&r.qty>0,'Item inválido');return {itemId:r.itemId as string,qty:r.qty as number,restock:r.restock===true}});return {saleId:d.saleId,reason:d.reason.trim(),lines,confirmed:d.confirmed===true};}
export function runReturn(ctx:CommandContext,d:ReturnType<typeof parse>){
 const {db,user,now,commandId}=ctx;const p=previewReturn(db,d.saleId,d.lines);
 check(d.confirmed||p.payments.every(x=>x.method==='dinheiro'),'Confirme o estorno externo no banco ou maquininha');
 const prior=listReturns(db,d.saleId);
 for(const [i,x] of p.payments.entries())applyRefundEffects(ctx,{id:commandId+':'+i,saleId:d.saleId,method:x.method,amount:x.amount,reason:d.reason});
 // Aloca a devolução na ordem dos lotes originais; itens sem reposição também consomem sua parcela.
 for(const line of p.lines){
   if(!line.restock)continue;
   let skip=prior.flatMap(r=>r.lines).filter(x=>x.itemId===line.itemId).reduce((n,x)=>n+x.qty,0),left=line.qty;
   const moves=db.prepare("SELECT * FROM stock_moves WHERE ref=? AND sku=? AND kind='venda' ORDER BY id").all(d.saleId,line.sku);
   const insert=db.prepare("INSERT INTO stock_moves(id,sku,kind,qty,unit_cost,lot_id,reason,ref,at,user_id) VALUES(?,?,'devolucao_cliente',?,?,?,?,?,?,?)");
   for(const m of moves){const qty=-Number(m.qty),used=Math.min(skip,qty);skip-=used;const take=Math.min(left,qty-used);if(take>0){insert.run(commandId+':'+String(m.id),line.sku,take,Number(m.unit_cost),m.lot_id,d.reason,d.saleId,now,user.id);left-=take;}if(!left)break;}
   check(left===0,'Movimento original de estoque não encontrado; não é possível repor automaticamente');
 }
 if(p.amount)estornarComissao(db,{saleId:d.saleId,devolucaoId:commandId,devolvidoCents:p.amount,now});
 db.prepare('INSERT INTO sale_returns(id,sale_id,reason,user_id,created_at,amount,lines,payments) VALUES(?,?,?,?,?,?,?,?)').run(commandId,d.saleId,d.reason,user.id,now,p.amount,JSON.stringify(p.lines),JSON.stringify(p.payments));
 return {id:commandId,...p};
}
registerCommand({action:'sale.return',permission:'return',parse,run:runReturn,entity:d=>d.saleId,auditDetail:(d,r)=>({reason:d.reason,amount:r.amount})});
