// Ordens de serviço: leitura, reserva de peças e ligação com a venda.
import type { Db } from '../../db.ts';
import { getSetting } from '../../db.ts';
import { check } from '../../errors.ts';
import { DEFAULT_RULES, pendingReceipts, RESERVING, type OrderRules, type OrderStatus, type FieldReport, type ServiceOrder } from '../../../src/features/servicos/ordens.ts';

type Row = Record<string, any>;
const SELECT = `SELECT o.*, s.number AS sale_number,
  COALESCE((SELECT SUM(CASE kind WHEN 'sinal' THEN amount ELSE -amount END) FROM service_order_payments p WHERE p.order_id = o.id),0) AS paid,
  COALESCE((SELECT number FROM service_orders w WHERE w.id = o.coverage_ref AND o.coverage = 'garantia'), (SELECT number FROM service_contracts c WHERE c.id = o.coverage_ref AND o.coverage = 'contrato')) AS coverage_number
  FROM service_orders o LEFT JOIN sales s ON s.id = o.sale_id`;

/** A OS com o que só o servidor usa. */
export type StoredOrder = ServiceOrder & { round: number };
function fieldOf(r: Row, round: number): FieldReport | null {
  if (!r) return null;
  const { round: seen, ...d } = JSON.parse(r.doc);
  // A loja reabriu e o celular ainda não soube: não vale como concluída.
  const status = d.status === 'concluida' && seen < round ? 'em_atendimento' : d.status;
  return { ...d, status, toReview: status === 'concluida' && r.reviewed_round !== round };
}
function toOrders(db: Db, rows: Row[]): StoredOrder[] {
  const field = db.prepare('SELECT doc,reviewed_round FROM service_order_field WHERE order_id = ?');
  const receipts = db.prepare('SELECT id,method,amount,person,at,accepted FROM service_order_receipts WHERE order_id = ? ORDER BY at,id');
  const files = db.prepare('SELECT id,kind,moment,caption,at,file FROM service_order_files WHERE order_id = ? ORDER BY at,id');
  const serials = db.prepare('SELECT sku,serial FROM service_order_serials WHERE order_id = ? ORDER BY sku,serial');
  const warranties = db.prepare('SELECT sku,until FROM service_order_warranties WHERE order_id = ? ORDER BY sku');
  const parts = db.prepare('SELECT sku,separated,taken,returned FROM service_order_parts WHERE order_id = ?');
  const moves = db.prepare('SELECT kind,person,items,user_name,at FROM service_order_moves WHERE order_id = ? ORDER BY at DESC, rowid DESC LIMIT 20');
  return rows.map((r) => ({
    id: r.id, number: r.number, kind: r.kind, status: r.status, customer: r.customer, phone: r.phone, address: r.address, equipment: r.equipment,
    technician: r.technician, description: r.description, scheduledAt: r.scheduled_at, items: JSON.parse(r.items), discount: r.discount, total: r.total, paid: r.paid,
    auth: r.auth_at === null ? null : { at: r.auth_at, by: r.auth_by, how: r.auth_how, total: r.auth_total },
    parts: (parts.all(r.id) as Row[]).map((p) => ({ sku: p.sku, separated: p.separated, taken: p.taken, returned: p.returned })),
    moves: (moves.all(r.id) as Row[]).map((m) => ({ kind: m.kind, person: m.person, items: JSON.parse(m.items), userName: m.user_name, at: m.at })),
    fieldType: r.field_type, round: r.field_round, coverage: r.coverage, coverageRef: r.coverage_ref ? { id: r.coverage_ref, number: r.coverage_number ?? 0 } : null, completedAt: r.completed_at,
    field: fieldOf(field.get(r.id) as Row, r.field_round), receipts: (receipts.all(r.id) as Row[]).map((x) => ({ ...x, accepted: x.accepted === null ? null : x.accepted === 1 }) as ServiceOrder['receipts'][number]),
    files: (files.all(r.id) as Row[]).map(({ file, ...x }) => ({ ...x, ready: file !== '' }) as ServiceOrder['files'][number]), serials: (serials.all(r.id) as Row[]).map((x) => ({ sku: x.sku, serial: x.serial })), warranties: (warranties.all(r.id) as Row[]).map((x) => ({ sku: x.sku, until: x.until })),
    saleId: r.sale_id, saleNumber: r.sale_number, createdAt: r.created_at, updatedAt: r.updated_at,
  }));
}

export const orderRules = (db: Db): OrderRules => ({ ...DEFAULT_RULES, ...getSetting<Partial<OrderRules>>(db, 'orders.rules', {}) });

export function getOrder(db: Db, id: string): StoredOrder | null {
  const r = db.prepare(SELECT + ' WHERE o.id = ?').get(id) as Row | undefined;
  return r ? toOrders(db, [r])[0] : null;
}
export function mustOrder(db: Db, id: string, ...allowed: OrderStatus[]): StoredOrder {
  const o = getOrder(db, id);
  check(o, 'Ordem de serviço não encontrada');
  check(o.status !== 'faturada' && o.status !== 'cancelada' || allowed.includes(o.status), `A OS ${o.number} já está encerrada`);
  if (allowed.length) check(allowed.includes(o.status), `A situação da OS ${o.number} não permite esta operação`);
  return o;
}

/** Em andamento sempre completas; encerradas, só as 50 mais recentes. */
export const listFieldOrders = (db: Db) => toOrders(db, db.prepare(SELECT + " WHERE o.kind = 'campo' AND o.status IN ('autorizada','execucao') ORDER BY o.scheduled_at IS NULL, o.scheduled_at, o.number").all() as Row[]);
export function listOrders(db: Db): StoredOrder[] {
  const active = db.prepare(SELECT + " WHERE o.status IN ('orcamento','autorizada','execucao','concluida') ORDER BY o.number DESC").all() as Row[];
  const closed = db.prepare(SELECT + " WHERE o.status IN ('faturada','cancelada') ORDER BY o.updated_at DESC, o.number DESC LIMIT 50").all() as Row[];
  return toOrders(db, [...active, ...closed]);
}
/** Para o estoquista: o que está reservado e o que ficou na rua depois de um cancelamento. */
export function pickingOrders(db: Db): ServiceOrder[] {
  return toOrders(db, db.prepare(SELECT + ` WHERE o.status IN ('autorizada','execucao') OR (o.status = 'cancelada' AND EXISTS (SELECT 1 FROM service_order_parts p WHERE p.order_id = o.id AND p.taken > p.returned))
    ORDER BY o.scheduled_at IS NULL, o.scheduled_at, o.number`).all() as Row[]);
}

/** Quantidade guardada para OS, por produto. `except` tira uma OS da conta. */
export function reservedBySku(db: Db, except?: string): Map<string, number> {
  const out = new Map<string, number>();
  const rows = db.prepare(`SELECT i.value ->> 'productId' AS sku, SUM(MAX(0, (i.value ->> 'qty') - COALESCE(p.taken - p.returned, 0))) AS qty
    FROM service_orders o, json_each(o.items) i JOIN products pr ON pr.id = i.value ->> 'productId' AND pr.is_service = 0
    LEFT JOIN service_order_parts p ON p.order_id = o.id AND p.sku = i.value ->> 'productId'
    WHERE o.status IN (${RESERVING.map(() => '?').join(',')}) AND o.id <> ? GROUP BY 1`).all(...RESERVING, except ?? '') as Row[];
  for (const r of rows) if (r.qty > 0) out.set(r.sku, r.qty);
  return out;
}
export const shelfQty = (db: Db, sku: string) => Number((db.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock_balance WHERE sku = ?').get(sku) as Row).q);

/** Devolve ao estoque pelo mesmo lote e custo da saída. Não deixa voltar mais do que saiu. */
export function restockFromOrder(db: Db, p: { orderId: string; sku: string; qty: number; id: string; reason: string; now: number; userId: string }): void {
  const lots = db.prepare('SELECT lot_id, unit_cost, -SUM(qty) AS out FROM stock_moves WHERE ref = ? AND sku = ? GROUP BY lot_id, unit_cost HAVING out > 0 ORDER BY MAX(at) DESC').all('os:' + p.orderId, p.sku) as Row[];
  const insert = db.prepare("INSERT INTO stock_moves(id,sku,kind,qty,unit_cost,lot_id,reason,ref,at,user_id) VALUES(?,?,'devolucao_cliente',?,?,?,?,?,?,?)");
  let left = p.qty;
  for (const [i, l] of lots.entries()) {
    const take = Math.min(left, l.out);
    if (take > 0) insert.run(`${p.id}:${p.sku}:${i}`, p.sku, take, l.unit_cost, l.lot_id, p.reason, 'os:' + p.orderId, p.now, p.userId);
    left -= take;
    if (!left) break;
  }
  check(left === 0, 'A quantidade devolvida é maior do que a retirada');
  db.prepare('UPDATE service_order_parts SET returned = returned + ? WHERE order_id = ? AND sku = ?').run(p.qty, p.orderId, p.sku);
}

export const orderOfSale = (db: Db, saleId: string) => (db.prepare('SELECT id FROM service_orders WHERE sale_id = ?').get(saleId) as { id: string } | undefined)?.id ?? null;

/** O sinal usado numa venda, aberto nas formas em que entrou no caixa. */
export function depositMethods(db: Db, saleId: string): { method: 'dinheiro' | 'pix' | 'credito' | 'debito'; amount: number }[] {
  return db.prepare(`SELECT method, SUM(CASE p.kind WHEN 'sinal' THEN amount ELSE -amount END) AS amount FROM service_order_payments p JOIN service_orders o ON o.id = p.order_id
    WHERE o.sale_id = ? GROUP BY method HAVING amount > 0 ORDER BY method`).all(saleId) as any[];
}

/** Chamado dentro da transação da venda: uma ordem só pode ser cobrada uma vez. */
export function billOrder(db: Db, orderId: string, saleId: string, now: number): void {
  db.prepare("UPDATE service_orders SET status = 'faturada', sale_id = ?, updated_at = ? WHERE id = ?").run(saleId, now, orderId);
}
export function billableOrder(db: Db, orderId: string): ServiceOrder {
  const o = getOrder(db, orderId);
  check(o, 'Ordem de serviço não encontrada');
  check(o.status !== 'faturada', `A OS ${o.number} já foi cobrada na venda ${o.saleNumber}`);
  check(o.status === 'concluida', `A OS ${o.number} não está pronta para cobrar`);
  check(!pendingReceipts(o).length, `Confira antes o dinheiro que o técnico recebeu na OS ${o.number}`);
  return o;
}

/** Venda cancelada: a ordem volta para a fila de cobrança. As peças seguem com o cliente. */
export function reopenOrderOfSale(db: Db, saleId: string, now: number): void {
  db.prepare("UPDATE service_orders SET status = 'concluida', sale_id = NULL, updated_at = ? WHERE sale_id = ?").run(now, saleId);
}
