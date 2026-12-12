// Venda: gravada de uma vez, imutável, com número sequencial persistido.
// O catálogo no servidor chega no P1; por enquanto o cliente manda o retrato do item (nome, preço).
import {cardSnapshot} from '../modules/pagamentos/card-terms.ts';
import {checkPoint,consumePoint} from '../modules/pagamentos/point.ts';
import {checkCheckoutPix,consumeCheckoutPix} from '../modules/pagamentos/checkout-pix.ts';
import {enqueueReceipt} from '../modules/peripherals/runtime.ts';
import { randomUUID } from 'node:crypto';
import { registerCommand } from '../commands.ts';
import { nextNumber, type Db } from '../db.ts';
import { check, ruleError } from '../errors.ts';
import { can } from '../permissions.ts';
import { applySaleEffects, applyRefundEffects } from './operacao.ts';
import { loadCatalog, loadStockSnapshot, loadPromotions } from '../modules/p1/repo.ts';
import { activePromotions,promotionDiscounts } from '../../src/features/promotions/promotions.ts';
import { allocateCents } from '../../src/features/shared/rules.ts';
import { lancarComissaoVenda,estornarComissao,listSellers } from './diferenciais.ts';
import { getLicense } from '../modules/licenca/instancia.ts';

/** Formas aceitas (P1: crédito, débito e fiado). A coluna é TEXT: novas formas não pedem migration. */
export const PAYMENT_METHODS = new Set(['dinheiro', 'credito', 'debito', 'pix', 'fiado']);
const MAX_CENTS = 100_000_000; // R$ 1 milhão, mesmo limite do domínio
const int = (v: unknown, min = 0, max = MAX_CENTS) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;

export interface SaleInput {
  customer: string | null;
  customerId: string | null;
  sellerId: string | null;
  items: { productId: string; ean: string | null; name: string; unitPrice: number; qty: number }[];
  discount: number;
  payments: { method: string; amount: number; installments?:number;acquirer?:string }[];
  /** Obrigatório quando há pagamento em fiado: cliente cadastrado (id ou nome) e vencimento. */
  fiado: { customerId: string; due: string } | null;
}

/** Total da linha: preço unitário (centavos) × quantidade (milésimos), arredondado. */
export const lineTotal = (unitPrice: number, qtyMilli: number) => Number((BigInt(unitPrice)*BigInt(qtyMilli)+500n)/1000n);

export function parseSale(v: unknown): SaleInput {
  if (!v || typeof v !== 'object') throw ruleError('Venda inválida');
  const d = v as Record<string, unknown>;
  check(Array.isArray(d.items) && d.items.length > 0 && d.items.length <= 500, 'A venda precisa ter de 1 a 500 itens');
  const items = (d.items as unknown[]).map((raw) => {
    const i = (raw ?? {}) as Record<string, unknown>;
    check(typeof i.productId === 'string' && i.productId.length > 0 && i.productId.length <= 64, 'Item sem produto');
    check(typeof i.name === 'string' && i.name.trim() && i.name.length <= 200, 'Item sem nome');
    check(i.ean == null || (typeof i.ean === 'string' && /^\d{1,14}$/.test(i.ean)), 'EAN inválido');
    check(int(i.unitPrice), 'Preço acima do limite ou inválido');
    check(int(i.qty, 1, 1_000_000_000), 'Quantidade inválida');
    return { productId: i.productId, ean: (i.ean as string | null) ?? null, name: i.name.trim(), unitPrice: i.unitPrice as number, qty: i.qty as number };
  });
  check(d.discount === undefined || int(d.discount), 'Desconto inválido');
  check(Array.isArray(d.payments) && d.payments.length > 0 && d.payments.length <= 20, 'Informe o pagamento');
  const payments = (d.payments as unknown[]).map((raw) => {
    const p = (raw ?? {}) as Record<string, unknown>;
    check(typeof p.method === 'string' && PAYMENT_METHODS.has(p.method), 'Forma de pagamento inválida');
    check(int(p.amount, 1), 'Valor de pagamento inválido');
    check(p.installments===undefined||(p.method==='credito'&&int(p.installments,1,12))||(p.method==='debito'&&p.installments===1),'Parcelamento inválido');
    check(p.acquirer===undefined||(['credito','debito'].includes(p.method)&&typeof p.acquirer==='string'&&p.acquirer.length>0&&p.acquirer.length<=80),'Adquirente inválida');
    return { method: p.method, amount: p.amount as number, installments:p.installments as number|undefined,acquirer:p.acquirer as string|undefined };
  });
  const customer = typeof d.customer === 'string' && d.customer.trim() ? d.customer.trim().slice(0, 120) : null;
  check(d.customerId==null||(typeof d.customerId==='string'&&d.customerId.length>0&&d.customerId.length<=64),'Cliente inválido');
  const customerId=typeof d.customerId==='string'?d.customerId:null;
  const f = d.fiado as Record<string, unknown> | null | undefined;
  check(f == null || (typeof f.customerId === 'string' && typeof f.due === 'string'), 'Fiado inválido');
  const fiado = f ? { customerId: f.customerId as string, due: f.due as string } : null;
  return { customer, customerId, sellerId:typeof d.sellerId==='string'?d.sellerId:null, items, discount: (d.discount as number | undefined) ?? 0, payments, fiado };
}

export function saleTotals(s: SaleInput) {
  const subtotal = s.items.reduce((n, i) => n + lineTotal(i.unitPrice, i.qty), 0);
  const paid = s.payments.reduce((n, p) => n + p.amount, 0);
  const total = subtotal - s.discount;
  const cash = s.payments.filter((p) => p.method === 'dinheiro').reduce((n, p) => n + p.amount, 0);
  return { subtotal, total, paid, change: paid - total, cash, itemCount: s.items.reduce((n, i) => n + i.qty, 0) };
}

export interface SaleSummary {
  id: string;
  number: number;
  total: number;
  change: number;
  createdAt: number;
  /** Itens vendidos sem saldo suficiente (a venda não é bloqueada). */
  shortages: { sku: string; qty: number }[];
}

function verifyCatalog(db:Db,s:SaleInput,now:number) {
  const catalog=new Map(loadCatalog(db,s.items.map(i=>i.productId)).map(p=>[p.id,p]));
  const seen=new Set<string>();
  const products=s.items.map(i=>{
    const p=catalog.get(i.productId);
    check(p?.active,'Produto inexistente ou inativo');
    check(!seen.has(p.id),'Produto repetido na venda');seen.add(p.id);
    check(i.unitPrice===p.price,'Preço do produto mudou; confira o carrinho');
    check(p.unit==='kg'||i.qty%1000===0,'Quantidade fracionária inválida para unidade');
    check(i.ean===null||p.eans.includes(i.ean),'EAN não pertence ao produto');
    return p;
  });
  const promo=promotionDiscounts(s.items.map((i,n)=>({sku:i.productId,qty:products[n].unit==='kg'?i.qty:i.qty/1000,price:i.unitPrice,unit:products[n].unit})),activePromotions(loadPromotions(db),now)).discounts.reduce((n,v)=>n+v,0);
  check(s.discount>=promo,'Promoção alterada; confira o carrinho');
  return {products,promo};
}
registerCommand<SaleInput, SaleSummary>({
  action: 'sale.finalize',
  permission: 'sale',
  parse: (v) => {
    const s = parseSale(v);
    const t = saleTotals(s);
    check(int(t.subtotal)&&int(t.paid),'Subtotal ou pagamento acima do limite');
    check(s.discount <= t.subtotal, 'Desconto maior que o subtotal');
    check(t.paid >= t.total, 'Pagamento não cobre o total');
    // Troco só sai do dinheiro: cartão e Pix não podem passar do que falta pagar.
    check(t.change <= t.cash, 'Troco só é possível com pagamento em dinheiro');
    return s;
  },
  approval: ({ user,db,now }, s) =>
    s.discount > verifyCatalog(db,s,now).promo && !can(user, 'discount')
      ? { reason: 'Desconto exige aprovação de quem tem permissão de desconto', permission: 'discount' }
      : null,
  run: ({ db, user, now, commandId, approvedBy }, s) => {
    check(getLicense().status().usable,'Licença indisponível; regularize em Gestão > Licença');
    checkPoint(db,user.id,commandId,s.payments);
    checkCheckoutPix(db,user.id,commandId,s.payments.filter(p=>p.method==='pix').reduce((n,p)=>n+p.amount,0));
    const {products}=verifyCatalog(db,s,now);
    const stock=loadStockSnapshot(db,products.map(p=>p.id));
    const t = saleTotals(s);
    const selected=s.customerId?db.prepare('SELECT id,name,active FROM customers WHERE id=?').get(s.customerId):null;
    check(!s.customerId||selected&&selected.active===1,'Cliente inexistente ou inativo');
    if(selected&&s.fiado)check(s.fiado.customerId===selected.id,'Cliente do fiado divergente da venda');
    const customerName=selected?String(selected.name):s.customer;
    const id = randomUUID();
    const number = nextNumber(db, 'sale');
    db.prepare(
      `INSERT INTO sales(id,number,command_id,operator_id,operator_name,approved_by,customer_name,item_count,
         subtotal,discount,total,paid,change,created_at,customer_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, number, commandId, user.id, user.name, approvedBy?.name ?? null, customerName, t.itemCount, t.subtotal, s.discount, t.total, t.paid, t.change, now,s.customerId);
    const item = db.prepare('INSERT INTO sale_items(sale_id,line,product_id,ean,name,unit_price,qty,total,cost_snapshot,category_snapshot,unit_snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    s.items.forEach((i,n)=>{const p=products[n];item.run(id,n+1,i.productId,i.ean,[p.name,p.detail].filter(Boolean).join(' '),i.unitPrice,i.qty,lineTotal(i.unitPrice,i.qty),lineTotal(stock.avgCost[p.id]??p.cost,i.qty),p.category,p.unit);});
    const pay = db.prepare('INSERT INTO sale_payments(sale_id,line,method,amount,fee_cents,installments,acquirer,first_due_days) VALUES(?,?,?,?,?,?,?,?)');
    s.payments.forEach((p,n)=>{const c=cardSnapshot(db,commandId,p);pay.run(id,n+1,p.method,p.amount,c.fee,c.installments,c.acquirer,c.firstDueDays);});
    // P1: lança no turno do operador (dinheiro líquido do troco), cria o fiado e baixa o estoque.
    let changeLeft = t.change;
    const applied = s.payments.map((p) => {
      if (p.method !== 'dinheiro' || !changeLeft) return p as { method: 'dinheiro' | 'credito' | 'debito' | 'pix' | 'fiado'; amount: number };
      const take = Math.min(changeLeft, p.amount);
      changeLeft -= take;
      return { method: 'dinheiro' as const, amount: p.amount - take };
    });
    const { shortages } = applySaleEffects({ db, user, now }, { saleId: id, payments: applied, items: s.items, fiado: s.fiado });
    const seller=s.sellerId??listSellers(db).find(x=>x.active&&x.userId===user.id)?.id;
    if(seller){
      const gross=s.items.map(i=>lineTotal(i.unitPrice,i.qty));
      const discounts=s.discount?allocateCents(gross,s.discount):gross.map(()=>0);
      lancarComissaoVenda(db,{saleId:id,sellerId:seller,itens:products.map((p,n)=>({category:p.category,netCents:gross[n]-discounts[n]})),now});
    }
    enqueueReceipt(db,id,{store:{name:'MarketPDV'},number,at:new Date(now),operator:user.name,customer:customerName??undefined,lines:s.items.map((i,n)=>({name:[products[n].name,products[n].detail].filter(Boolean).join(' '),qty:i.qty,unit:products[n].unit,price:i.unitPrice,total:lineTotal(i.unitPrice,i.qty)})),subtotal:t.subtotal,discount:s.discount,total:t.total,payments:s.payments.map(p=>({label:p.method,amount:p.amount})),change:t.change,fiadoDue:s.fiado?.due},now);
    consumeCheckoutPix(db,commandId,id);consumePoint(db,commandId,id);
    return { id, number, total: t.total, change: t.change, createdAt: now, shortages };
  },
  entity: (_s, r) => 'venda:' + r.number,
  auditDetail: (s, r) => ({ total: r.total, discount: s.discount, items: s.items.length, methods: s.payments.map((p) => p.method) }),
});

registerCommand({
  action: 'sale.cancel',
  permission: 'cancel',
  parse: (v) => {
    const d = (v ?? {}) as Record<string, unknown>;
    check(typeof d.saleId === 'string' && d.saleId.length <= 64, 'Venda inválida');
    check(typeof d.reason === 'string' && d.reason.trim().length >= 3 && d.reason.length <= 500, 'Informe o motivo do cancelamento');
    return { saleId: d.saleId, reason: d.reason.trim(),externalConfirmed:d.externalConfirmed===true };
  },
  run: ({ db, user, now, approvedBy }, d) => {
    const sale = db.prepare('SELECT number,total,change FROM sales WHERE id = ?').get(d.saleId) as { number: number; total:number;change:number } | undefined;
    check(sale, 'Venda não encontrada');
    check(!db.prepare('SELECT 1 FROM sale_cancellations WHERE sale_id = ?').get(d.saleId), 'Venda já cancelada');
    check(!db.prepare('SELECT 1 FROM sale_returns WHERE sale_id=?').get(d.saleId),'Venda com devolução parcial: devolva apenas os itens restantes');
    const payments=db.prepare('SELECT method,amount FROM sale_payments WHERE sale_id=? ORDER BY line').all(d.saleId) as {method:string;amount:number}[];
    check(d.externalConfirmed||payments.every(p=>p.method==='dinheiro'||p.method==='fiado'),'Confirme o estorno externo no banco ou terminal');
    const debt=db.prepare('SELECT id,cancelled FROM fin_accounts WHERE request_id=?').get('fiado:'+d.saleId) as {id:string;cancelled:number}|undefined;
    if(payments.some(p=>p.method==='fiado')){
      check(debt,'Fiado sem vínculo financeiro');
      check(!db.prepare('SELECT 1 FROM fin_settlements WHERE account_id=?').get(debt.id),'Fiado já recebido: exige estorno financeiro antes do cancelamento');
      db.prepare("UPDATE fin_accounts SET cancelled=1,cancel_reason=? WHERE id=?").run(d.reason,debt.id);
    }
    let change=sale.change;
    for(const [i,p] of payments.entries()){
      const take=p.method==='dinheiro'?Math.min(change,p.amount):0;change-=take;
      if(p.method!=='fiado' && p.amount>take)applyRefundEffects({db,user,now},{id:d.saleId+':cancel:'+i,saleId:d.saleId,method:p.method as 'dinheiro'|'credito'|'debito'|'pix',amount:p.amount-take,reason:d.reason});
    }
    // Reverte exatamente os movimentos originais, inclusive lote, sem recriar validade fictícia.
    const moves=db.prepare("SELECT * FROM stock_moves WHERE ref=? AND kind='venda'").all(d.saleId) as {id:string;sku:string;qty:number;unit_cost:number;lot_id:string|null}[];
    const reverse=db.prepare("INSERT INTO stock_moves(id,sku,kind,qty,unit_cost,lot_id,reason,ref,at,user_id) VALUES(?,?,'devolucao_cliente',?,?,?,?,?,?,?)");
    for(const m of moves)reverse.run('cancel:'+m.id,m.sku,-m.qty,m.unit_cost,m.lot_id,d.reason,d.saleId,now,user.id);
    if(sale.total>0)estornarComissao(db,{saleId:d.saleId,devolucaoId:'cancel:'+d.saleId,devolvidoCents:sale.total,now});
    db.prepare('INSERT INTO sale_cancellations(sale_id,reason,user_id,user_name,approved_by,created_at) VALUES(?,?,?,?,?,?)')
      .run(d.saleId, d.reason, user.id, user.name, approvedBy?.name ?? null, now);
    return { saleId: d.saleId, number: sale.number, cancelled: true };
  },
  entity: (_d, r) => 'venda:' + r.number,
  auditDetail: (d) => ({ reason: d.reason }),
});

export function getSale(db: Db, where: { id?: string; number?: number }) {
  const s = (where.id
    ? db.prepare('SELECT * FROM sales WHERE id = ?').get(where.id)
    : db.prepare('SELECT * FROM sales WHERE number = ?').get(where.number ?? -1)) as Record<string, unknown> | undefined;
  if (!s) return null;
  const items = db.prepare('SELECT line,product_id,ean,name,unit_price,qty,total FROM sale_items WHERE sale_id = ? ORDER BY line').all(s.id as string);
  const payments = db.prepare('SELECT method,amount,installments FROM sale_payments WHERE sale_id = ? ORDER BY line').all(s.id as string);
  const cancellation = db.prepare('SELECT reason,user_name,approved_by,created_at FROM sale_cancellations WHERE sale_id = ?').get(s.id as string) ?? null;
  return {
    id: s.id, number: s.number, operator: s.operator_name, approvedBy: s.approved_by, customer: s.customer_name,
    subtotal: s.subtotal, discount: s.discount, total: s.total, paid: s.paid, change: s.change, createdAt: s.created_at,
    items: items.map((i) => ({ line: i.line, productId: i.product_id, ean: i.ean, name: i.name, unitPrice: i.unit_price, qty: i.qty, total: i.total })),
    payments: payments.map((p) => ({ method: p.method as string, amount: p.amount as number,...(p.method==='credito'&&typeof p.installments==='number'?{installments:p.installments}:{}) })),
    cancellation: cancellation ? { ...cancellation } : null,
    returns:db.prepare('SELECT id,amount,lines,created_at FROM sale_returns WHERE sale_id=? ORDER BY created_at').all(s.id as string).map(r=>({...r,lines:JSON.parse(String(r.lines))})),
  };
}

export function lastSaleNumber(db: Db): number {
  const r = db.prepare("SELECT value FROM counters WHERE key = 'sale'").get() as { value: number } | undefined;
  return r?.value ?? 0;
}
