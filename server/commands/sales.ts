// Venda: gravada de uma vez, imutável, com número sequencial persistido.
// O catálogo no servidor chega no P1; por enquanto o cliente manda o retrato do item (nome, preço).
import { randomUUID } from 'node:crypto';
import { registerCommand } from '../commands.ts';
import { nextNumber, type Db } from '../db.ts';
import { check, ruleError } from '../errors.ts';
import { can } from '../permissions.ts';
import { applySaleEffects } from './operacao.ts';

/** Formas aceitas (P1: crédito, débito e fiado). A coluna é TEXT: novas formas não pedem migration. */
export const PAYMENT_METHODS = new Set(['dinheiro', 'credito', 'debito', 'pix', 'fiado']);
const MAX_CENTS = 100_000_000_00; // R$ 100 milhões
const int = (v: unknown, min = 0, max = MAX_CENTS) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;

export interface SaleInput {
  customer: string | null;
  items: { productId: string; ean: string | null; name: string; unitPrice: number; qty: number }[];
  discount: number;
  payments: { method: string; amount: number }[];
  /** Obrigatório quando há pagamento em fiado: cliente cadastrado (id ou nome) e vencimento. */
  fiado: { customerId: string; due: string } | null;
}

/** Total da linha: preço unitário (centavos) × quantidade (milésimos), arredondado. */
export const lineTotal = (unitPrice: number, qtyMilli: number) => Math.round((unitPrice * qtyMilli) / 1000);

export function parseSale(v: unknown): SaleInput {
  if (!v || typeof v !== 'object') throw ruleError('Venda inválida');
  const d = v as Record<string, unknown>;
  check(Array.isArray(d.items) && d.items.length > 0 && d.items.length <= 500, 'A venda precisa ter de 1 a 500 itens');
  const items = (d.items as unknown[]).map((raw) => {
    const i = (raw ?? {}) as Record<string, unknown>;
    check(typeof i.productId === 'string' && i.productId.length > 0 && i.productId.length <= 64, 'Item sem produto');
    check(typeof i.name === 'string' && i.name.trim() && i.name.length <= 200, 'Item sem nome');
    check(i.ean == null || (typeof i.ean === 'string' && /^\d{1,14}$/.test(i.ean)), 'EAN inválido');
    check(int(i.unitPrice), 'Preço inválido');
    check(int(i.qty, 1, 1_000_000_000), 'Quantidade inválida');
    return { productId: i.productId, ean: (i.ean as string | null) ?? null, name: i.name.trim(), unitPrice: i.unitPrice as number, qty: i.qty as number };
  });
  check(d.discount === undefined || int(d.discount), 'Desconto inválido');
  check(Array.isArray(d.payments) && d.payments.length > 0 && d.payments.length <= 20, 'Informe o pagamento');
  const payments = (d.payments as unknown[]).map((raw) => {
    const p = (raw ?? {}) as Record<string, unknown>;
    check(typeof p.method === 'string' && PAYMENT_METHODS.has(p.method), 'Forma de pagamento inválida');
    check(int(p.amount, 1), 'Valor de pagamento inválido');
    return { method: p.method, amount: p.amount as number };
  });
  const customer = typeof d.customer === 'string' && d.customer.trim() ? d.customer.trim().slice(0, 120) : null;
  const f = d.fiado as Record<string, unknown> | null | undefined;
  check(f == null || (typeof f.customerId === 'string' && typeof f.due === 'string'), 'Fiado inválido');
  const fiado = f ? { customerId: f.customerId as string, due: f.due as string } : null;
  return { customer, items, discount: (d.discount as number | undefined) ?? 0, payments, fiado };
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

registerCommand<SaleInput, SaleSummary>({
  action: 'sale.finalize',
  permission: 'sale',
  parse: (v) => {
    const s = parseSale(v);
    const t = saleTotals(s);
    check(s.discount <= t.subtotal, 'Desconto maior que o subtotal');
    check(t.paid >= t.total, 'Pagamento não cobre o total');
    // Troco só sai do dinheiro: cartão e Pix não podem passar do que falta pagar.
    check(t.change <= t.cash, 'Troco só é possível com pagamento em dinheiro');
    return s;
  },
  approval: ({ user }, s) =>
    s.discount > 0 && !can(user, 'discount')
      ? { reason: 'Desconto exige aprovação de quem tem permissão de desconto', permission: 'discount' }
      : null,
  run: ({ db, user, now, commandId, approvedBy }, s) => {
    const t = saleTotals(s);
    const id = randomUUID();
    const number = nextNumber(db, 'sale');
    db.prepare(
      `INSERT INTO sales(id,number,command_id,operator_id,operator_name,approved_by,customer_name,item_count,
         subtotal,discount,total,paid,change,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, number, commandId, user.id, user.name, approvedBy?.name ?? null, s.customer, t.itemCount, t.subtotal, s.discount, t.total, t.paid, t.change, now);
    const item = db.prepare('INSERT INTO sale_items(sale_id,line,product_id,ean,name,unit_price,qty,total) VALUES(?,?,?,?,?,?,?,?)');
    s.items.forEach((i, n) => item.run(id, n + 1, i.productId, i.ean, i.name, i.unitPrice, i.qty, lineTotal(i.unitPrice, i.qty)));
    const pay = db.prepare('INSERT INTO sale_payments(sale_id,line,method,amount) VALUES(?,?,?,?)');
    s.payments.forEach((p, n) => pay.run(id, n + 1, p.method, p.amount));
    // P1: lança no turno do operador (dinheiro líquido do troco), cria o fiado e baixa o estoque.
    let changeLeft = t.change;
    const applied = s.payments.map((p) => {
      if (p.method !== 'dinheiro' || !changeLeft) return p as { method: 'dinheiro' | 'credito' | 'debito' | 'pix' | 'fiado'; amount: number };
      const take = Math.min(changeLeft, p.amount);
      changeLeft -= take;
      return { method: 'dinheiro' as const, amount: p.amount - take };
    });
    const { shortages } = applySaleEffects({ db, user, now }, { saleId: id, payments: applied, items: s.items, fiado: s.fiado });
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
    return { saleId: d.saleId, reason: d.reason.trim() };
  },
  run: ({ db, user, now, approvedBy }, d) => {
    const sale = db.prepare('SELECT number FROM sales WHERE id = ?').get(d.saleId) as { number: number } | undefined;
    check(sale, 'Venda não encontrada');
    check(!db.prepare('SELECT 1 FROM sale_cancellations WHERE sale_id = ?').get(d.saleId), 'Venda já cancelada');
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
  const payments = db.prepare('SELECT method,amount FROM sale_payments WHERE sale_id = ? ORDER BY line').all(s.id as string);
  const cancellation = db.prepare('SELECT reason,user_name,approved_by,created_at FROM sale_cancellations WHERE sale_id = ?').get(s.id as string) ?? null;
  return {
    id: s.id, number: s.number, operator: s.operator_name, approvedBy: s.approved_by, customer: s.customer_name,
    subtotal: s.subtotal, discount: s.discount, total: s.total, paid: s.paid, change: s.change, createdAt: s.created_at,
    items: items.map((i) => ({ line: i.line, productId: i.product_id, ean: i.ean, name: i.name, unitPrice: i.unit_price, qty: i.qty, total: i.total })),
    payments: payments.map((p) => ({ method: p.method as string, amount: p.amount as number })),
    cancellation: cancellation ? { ...cancellation } : null,
  };
}

export function lastSaleNumber(db: Db): number {
  const r = db.prepare("SELECT value FROM counters WHERE key = 'sale'").get() as { value: number } | undefined;
  return r?.value ?? 0;
}
