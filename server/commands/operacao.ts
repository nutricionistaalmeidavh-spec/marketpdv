// Comandos P1 (operação do mercado). As regras ficam em src/features (puras e testadas);
// aqui só carregamos o recorte do banco, aplicamos a regra e gravamos o que mudou.
import { registerCommand, type CommandContext } from '../commands.ts';
import { ruleError } from '../errors.ts';
import { can } from '../permissions.ts';
import { RuleError } from '../../src/features/shared/rules.ts';
import { localDate } from '../../src/features/shared/rules.ts';
import { closeShift, moveCash, openShift, recordReceipt, recordRefund, recordSale, type CloseInput, type PayMethod } from '../../src/features/cash/shift.ts';
import { upsertProduct, type CatalogProduct } from '../../src/features/catalog/products.ts';
import { applyImport, previewImport } from '../../src/features/catalog/csv.ts';
import { adjustTo, issue, issueSale, receive, returnFromCustomer } from '../../src/features/stock/ledger.ts';
import { cancelPurchase, receivePurchase, returnToSupplier, savePurchase, saveSupplier, sendPurchase, type Receipt, type Supplier } from '../../src/features/purchases/purchases.ts';
import { validatePromotion, type PromoRule } from '../../src/features/promotions/promotions.ts';
import { addReceivable, settle, validateCustomer, type Customer } from '../../src/features/customers/customers.ts';
import type { Db } from '../db.ts';
import * as repo from '../modules/p1/repo.ts';

/** Converte erro de regra do domínio em erro 400 com a mensagem para o operador. */
function rules<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RuleError) throw ruleError(e.message);
    throw e;
  }
}

import { linkAccount,settleLinked } from '../modules/financeiro/operacao.ts';

const obj = (v: unknown): Record<string, any> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw ruleError('Dados inválidos');
  return v as Record<string, any>;
};

/** Cada operador é um terminal lógico: o turno é dele (vários caixas na mesma loja). */
const terminalOf = (ctx: Pick<CommandContext, 'user'>) => ctx.user.id;

// ---------------- Caixa ----------------
function withCash<R>(ctx: CommandContext, fn: (book: ReturnType<typeof repo.loadCashBook>) => ReturnType<typeof repo.loadCashBook>, result: (b: ReturnType<typeof repo.loadCashBook>) => R): R {
  const before = repo.loadCashBook(ctx.db, terminalOf(ctx));
  const after = rules(() => fn(before));
  repo.saveCashBook(ctx.db, before, after, ctx.user.id);
  return result(after);
}

registerCommand({
  action: 'cash.open',
  permission: 'cash',
  parse: (v) => ({ opening: obj(v).opening, blind: obj(v).blind === true }),
  run: (ctx, d) =>
    withCash(ctx, (b) => openShift(b, { id: ctx.commandId, terminal: terminalOf(ctx), operatorId: ctx.user.id, opening: d.opening, blind: d.blind }, ctx.now), (b) => b.shifts.at(-1)),
  entity: (_d, r) => r?.id ?? null,
  auditDetail: (d) => ({ opening: d.opening, blind: d.blind }),
});

registerCommand({
  action: 'cash.move',
  permission: 'cash',
  parse: (v) => ({ kind: obj(v).kind as 'suprimento' | 'sangria', amount: obj(v).amount, reason: String(obj(v).reason ?? '') }),
  run: (ctx, d) => withCash(ctx, (b) => moveCash(b, terminalOf(ctx), { id: ctx.commandId, ...d }, ctx.now), (b) => b.moves.at(-1)),
  entity: (_d, r) => r?.id ?? null,
  auditDetail: (d) => ({ kind: d.kind, amount: d.amount, reason: d.reason }),
});

registerCommand({
  action: 'cash.close',
  permission: 'cash',
  parse: (v) => obj(v) as CloseInput,
  run: (ctx, d) =>
    withCash(ctx, (b) => closeShift(b, terminalOf(ctx), d, ctx.now), (b) => {
      const s = b.shifts[0];
      return { id: s.id, counted: s.counted, expected: s.expected, difference: s.difference, reconciliation: s.reconciliation ?? null };
    }),
  entity: (_d, r) => r.id,
  auditDetail: (_d, r) => ({ counted: r.counted, expected: r.expected, difference: r.difference }),
});

// ---------------- Efeitos da venda (chamados pelo sale.finalize do P0) ----------------
export interface SaleEffectsInput {
  saleId: string;
  payments: { method: PayMethod; amount: number }[];
  items: { productId: string; qty: number }[];
  fiado?: { customerId: string; due: string } | null;
  /** Peças de OS: já saíram do estoque na retirada pelo técnico. */
  delivered?: ReadonlySet<string>;
}

/**
 * Lança a venda no turno do operador, cria o fiado e baixa o estoque (FEFO).
 * Deve rodar na mesma transação do sale.finalize. Falta de estoque não bloqueia: volta como aviso.
 */
export function applySaleEffects(ctx: Pick<CommandContext, 'db' | 'user' | 'now'>, s: SaleEffectsInput): { shortages: { sku: string; qty: number }[] } {
  return rules(() => {
    const before = repo.loadCashBook(ctx.db, terminalOf(ctx),false);
    // saleId recém criado, a idempotência é garantida pelo executor e pelo ID único da venda.
    // Sem pagamento agora: OS quitada só com o sinal, que já entrou no caixa quando foi recebido.
    if (s.payments.length) repo.saveCashBook(ctx.db, before, recordSale(before, terminalOf(ctx), s.saleId, s.payments, ctx.now), ctx.user.id);
    const fiado = s.payments.filter((p) => p.method === 'fiado').reduce((n, p) => n + p.amount, 0);
    if (fiado) {
      if (!s.fiado) throw new RuleError('Fiado exige cliente cadastrado');
      const all = repo.loadCustomers(ctx.db);
      const customer = all.find((c) => c.id === s.fiado!.customerId) ?? all.find((c) => c.name.toLowerCase() === s.fiado!.customerId.trim().toLowerCase());
      if (!customer) throw new RuleError('Cliente não encontrado');
      const rs = repo.loadReceivables(ctx.db, customer.id);
      const id='fiado:'+s.saleId;
      repo.saveReceivables(ctx.db,rs,addReceivable(rs,customer,{id,saleId:s.saleId,amount:fiado,due:s.fiado.due},ctx.now));
      linkAccount(ctx.db,ctx.user.id,ctx.now,id,{kind:'receber',category:'fiado',name:'Fiado de venda',party:customer.name,amount:fiado,due:s.fiado.due});
    }
    const known = new Set(repo.loadCatalog(ctx.db,s.items.map(i=>i.productId)).filter((p) => !p.service).map((p) => p.id)); // serviço não baixa estoque
    const lines = s.items.filter((i) => known.has(i.productId) && !s.delivered?.has(i.productId)).map((i) => ({ sku: i.productId, qty: i.qty }));
    const stock = repo.loadStockSnapshot(ctx.db, [...new Set(lines.map((l) => l.sku))]);
    const r = issueSale(stock, s.saleId, lines, localDate(ctx.now), ctx.now);
    repo.saveStock(ctx.db, stock, r.book, ctx.user.id);
    return { shortages: r.shortages };
  });
}

/** Estorno de cancelamento/devolução no turno; com `restock`, a mercadoria volta ao estoque. */
export function applyRefundEffects(
  ctx: Pick<CommandContext, 'db' | 'user' | 'now'>,
  p: { id: string; saleId: string; method: Exclude<PayMethod, 'fiado'>; amount: number; reason: string; restock?: { sku: string; qty: number }[] },
): void {
  rules(() => {
    if (p.amount > 0) {
      const before = repo.loadCashBook(ctx.db, terminalOf(ctx));
      repo.saveCashBook(ctx.db, before, recordRefund(before, terminalOf(ctx), { id: p.id, method: p.method, amount: p.amount, reason: p.reason, ref: p.saleId }, ctx.now), ctx.user.id);
    }
    for (const [i, l] of (p.restock ?? []).entries()) {
      const st = repo.loadStock(ctx.db, [l.sku]);
      repo.saveStock(ctx.db, st, returnFromCustomer(st, { id: `${p.id}:${i}`, sku: l.sku, qty: l.qty, ref: p.saleId }, ctx.now), ctx.user.id);
    }
  });
}

// ---------------- Produtos ----------------
registerCommand({
  action: 'product.save',
  permission: 'catalog',
  parse: (v) => obj(v) as CatalogProduct,
  run: ({ db, now }, p) => {
    const next = rules(() => upsertProduct(repo.loadCatalog(db), p));
    const saved = next.find((x) => x.id === p.id)!;
    if (saved.service && db.prepare('SELECT 1 FROM stock_balance WHERE sku = ? AND qty <> 0').get(saved.id)) throw ruleError('Zere o estoque antes de transformar o produto em serviço');
    repo.saveProduct(db, saved, now);
    return saved;
  },
  entity: (d) => d.id,
  auditDetail: (d) => ({ code: d.code, price: d.price }),
});

registerCommand({
  action: 'product.import',
  permission: 'catalog',
  parse: (v) => ({ csv: String(obj(v).csv ?? ''), confirm: obj(v).confirm === true }),
  run: ({ db, now }, d) => {
    if (d.csv.length > 2_000_000) throw ruleError('Arquivo grande demais (máx. 2 MB)');
    const catalog = repo.loadCatalog(db);
    const preview = previewImport(d.csv, catalog);
    if (!d.confirm) return { preview, applied: 0 };
    const next = rules(() => applyImport(preview, catalog));
    const changed = new Set(preview.map((l) => l.product!.id));
    for (const p of next) if (changed.has(p.id)) repo.saveProduct(db, p, now);
    return { preview, applied: changed.size };
  },
  auditDetail: (_d, r) => ({ applied: r.applied }),
});

// ---------------- Estoque ----------------
function withStock<R>(ctx: CommandContext, skus: string[], fn: (b: ReturnType<typeof repo.loadStock>) => ReturnType<typeof repo.loadStock>, out: R): R {
  const before = repo.loadStock(ctx.db, skus);
  repo.saveStock(ctx.db, before, rules(() => fn(before)), ctx.user.id);
  return out;
}
const requireSku = (db: Db, sku: unknown) => {
  const p = typeof sku === 'string' ? db.prepare('SELECT is_service FROM products WHERE id = ?').get(sku) : undefined;
  if (typeof sku !== 'string' || !p) throw ruleError('Produto não encontrado');
  if (p.is_service) throw ruleError('Serviço não tem estoque');
  return sku;
};

registerCommand({
  action: 'stock.receive',
  permission: 'stock',
  parse: (v) => obj(v),
  run: (ctx, d) => withStock(ctx, [requireSku(ctx.db, d.sku)], (b) => receive(b, { id: ctx.commandId, sku: d.sku, qty: d.qty, unitCost: d.unitCost, reason: d.reason ?? 'Entrada avulsa', lot: d.lot ?? null }, ctx.now), { ok: true }),
  entity: (d) => d.sku,
  auditDetail: (d) => ({ qty: d.qty, unitCost: d.unitCost, lot: d.lot?.lot ?? null }),
});

registerCommand({
  action: 'stock.adjust',
  permission: 'stock',
  parse: (v) => obj(v),
  run: (ctx, d) => withStock(ctx, [requireSku(ctx.db, d.sku)], (b) => adjustTo(b, { id: ctx.commandId, sku: d.sku, counted: d.counted, reason: String(d.reason ?? ''), lotId: d.lotId ?? null }, ctx.now), { ok: true }),
  entity: (d) => d.sku,
  auditDetail: (d) => ({ counted: d.counted, reason: d.reason }),
});

registerCommand({
  action: 'stock.loss',
  permission: 'stock',
  parse: (v) => obj(v),
  run: (ctx, d) =>
    withStock(ctx, [requireSku(ctx.db, d.sku)], (b) => issue(b, { id: ctx.commandId, sku: d.sku, qty: d.qty, kind: 'perda', reason: String(d.reason ?? ''), lotId: d.lotId }, localDate(ctx.now), ctx.now).book, { ok: true }),
  entity: (d) => d.sku,
  auditDetail: (d) => ({ qty: d.qty, reason: d.reason }),
});

// ---------------- Compras ----------------
function withPurchases<R>(ctx: CommandContext, fn: (b: ReturnType<typeof repo.loadPurchases>) => ReturnType<typeof repo.loadPurchases>, out: (b: ReturnType<typeof repo.loadPurchases>) => R): R {
  const before = repo.loadPurchases(ctx.db);
  const after = rules(() => fn(before));
  repo.savePurchases(ctx.db, before, after, ctx.now);
  return out(after);
}

registerCommand({
  action: 'supplier.save',
  permission: 'stock',
  parse: (v) => obj(v) as Supplier,
  run: (ctx, s) => withPurchases(ctx, (b) => saveSupplier(b, s), (b) => b.suppliers.find((x) => x.id === s.id)),
  entity: (d) => d.id,
});

registerCommand({
  action: 'purchase.save',
  permission: 'stock',
  parse: (v) => obj(v),
  run: (ctx, p) => {
    if (Array.isArray(p.lines) && repo.loadCatalog(ctx.db, p.lines.map((l: { sku?: unknown }) => String(l?.sku))).some((x) => x.service)) throw ruleError('Serviço não entra em pedido de compra');
    return withPurchases(ctx, (b) => savePurchase(b, p as Parameters<typeof savePurchase>[1], ctx.now), (b) => b.purchases.find((x) => x.id === p.id));
  },
  entity: (d) => d.id,
});

registerCommand({
  action: 'purchase.send',
  permission: 'stock',
  parse: (v) => ({ id: String(obj(v).id) }),
  run: (ctx, d) => withPurchases(ctx, (b) => sendPurchase(b, d.id), () => ({ ok: true })),
  entity: (d) => d.id,
});

registerCommand({
  action: 'purchase.cancel',
  permission: 'stock',
  parse: (v) => ({ id: String(obj(v).id), reason: String(obj(v).reason ?? '') }),
  run: (ctx, d) => withPurchases(ctx, (b) => cancelPurchase(b, d.id, d.reason), () => ({ ok: true })),
  entity: (d) => d.id,
  auditDetail: (d) => ({ reason: d.reason }),
});

registerCommand({
  action: 'purchase.receive',
  permission: 'stock',
  parse: (v) => ({ id: String(obj(v).id), lines: obj(v).lines as Receipt['lines'] }),
  run: (ctx, d) => {
    const book = repo.loadPurchases(ctx.db);
    const purchase = book.purchases.find((p) => p.id === d.id);
    if (!purchase) throw ruleError('Pedido não encontrado');
    const stock = repo.loadStock(ctx.db, purchase.lines.map((l) => l.sku));
    const r = rules(() => receivePurchase(book, stock, { id: ctx.commandId, at: ctx.now, amount: 0, lines: d.lines }, d.id, ctx.now));
    repo.savePurchases(ctx.db, book, r.book, ctx.now);
    const known=new Set(book.payables.map(p=>p.id));
    for(const p of r.book.payables.filter(p=>!known.has(p.id)&&p.amount!==0)){
      const party=r.book.suppliers.find(s=>s.id===p.supplierId)?.name??'';
      linkAccount(ctx.db,ctx.user.id,ctx.now,'compra:'+p.id,{kind:p.amount>0?'pagar':'receber',category:p.amount>0?'mercadoria':'credito_fornecedor',name:p.description.slice(0,120),party,amount:Math.abs(p.amount),due:p.due});
    }
    repo.saveStock(ctx.db, stock, r.stock, ctx.user.id);
    return r.book.purchases.find((p) => p.id === d.id);
  },
  entity: (d) => d.id,
});

registerCommand({
  action: 'purchase.returnItems',
  permission: 'stock',
  parse: (v) => ({ purchaseId: String(obj(v).purchaseId), lines: obj(v).lines, reason: String(obj(v).reason ?? '') }),
  run: (ctx, d) => {
    const book = repo.loadPurchases(ctx.db);
    const purchase = book.purchases.find((p) => p.id === d.purchaseId);
    if (!purchase) throw ruleError('Pedido não encontrado');
    const stock = repo.loadStock(ctx.db, purchase.lines.map((l) => l.sku));
    const r = rules(() => returnToSupplier(book, stock, { id: ctx.commandId, ...d }, localDate(ctx.now), ctx.now));
    repo.savePurchases(ctx.db, book, r.book, ctx.now);
    const known=new Set(book.payables.map(p=>p.id));
    for(const p of r.book.payables.filter(p=>!known.has(p.id)&&p.amount!==0)){
      const party=r.book.suppliers.find(s=>s.id===p.supplierId)?.name??'';
      linkAccount(ctx.db,ctx.user.id,ctx.now,'compra:'+p.id,{kind:p.amount>0?'pagar':'receber',category:p.amount>0?'mercadoria':'credito_fornecedor',name:p.description.slice(0,120),party,amount:Math.abs(p.amount),due:p.due});
    }
    repo.saveStock(ctx.db, stock, r.stock, ctx.user.id);
    return { ok: true };
  },
  entity: (d) => d.purchaseId,
  auditDetail: (d) => ({ reason: d.reason }),
});

// ---------------- Promoções ----------------
registerCommand({
  action: 'promotion.save',
  permission: 'catalog',
  parse: (v) => obj(v) as PromoRule,
  run: ({ db, now }, r) => {
    const products = repo.loadCatalog(db).map((p) => ({ id: p.id, unit: p.unit, active: p.active }));
    const v = rules(() => validatePromotion(r, products));
    repo.savePromotion(db, v, now);
    return v;
  },
  entity: (d) => d.id,
  auditDetail: (d) => ({ kind: d.kind, price: d.price, active: d.active }),
});

// ---------------- Clientes e fiado ----------------
registerCommand({
  action: 'customer.save',
  permission: 'customers',
  parse: (v) => obj(v) as Customer,
  approval: ({ db,user }, c) => {
    // Aumentar limite de fiado exige quem tem permissão financeira.
    const old = repo.loadCustomers(db).find((x) => x.id === c.id);
    return !can(user,'finance') && (c.creditLimit ?? 0) > (old?.creditLimit ?? 0) ? { reason: 'Liberar limite de fiado exige aprovação', permission: 'finance' } : null;
  },
  run: ({ db, now }, c) => {
    const v = rules(() => validateCustomer(c, repo.loadCustomers(db)));
    repo.saveCustomer(db, v, now);
    return v;
  },
  entity: (d) => d.id,
  auditDetail: (d) => ({ creditLimit: d.creditLimit }),
});

registerCommand({
  action: 'receivable.settle',
  permission: 'cash',
  parse: (v) => ({ customerId: String(obj(v).customerId), amount: obj(v).amount, method: obj(v).method as Exclude<PayMethod, 'fiado'> }),
  run: (ctx, d) =>
    rules(() => {
      if (!['dinheiro', 'pix', 'credito', 'debito'].includes(d.method)) throw new RuleError('Forma de recebimento inválida');
      const rs = repo.loadReceivables(ctx.db, d.customerId);
      const r = settle(rs, d.customerId, d.amount);
      for(const a of r.applied)settleLinked(ctx.db,ctx.user.id,ctx.now,a.id,a.amount,d.method==='credito'||d.method==='debito'?'cartao':d.method,ctx.commandId+':'+a.id);
      repo.saveReceivables(ctx.db, rs, r.receivables);
      const before = repo.loadCashBook(ctx.db, terminalOf(ctx));
      repo.saveCashBook(ctx.db, before, recordReceipt(before, terminalOf(ctx), { id: ctx.commandId, method: d.method, amount: d.amount, ref: d.customerId }, ctx.now), ctx.user.id);
      return { applied: r.applied };
    }),
  entity: (d) => d.customerId,
  auditDetail: (d) => ({ amount: d.amount, method: d.method }),
});
