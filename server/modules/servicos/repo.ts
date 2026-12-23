// Ordens de serviço: leitura e mudança de situação ligada à venda.
import type { Db } from '../../db.ts';
import { check } from '../../errors.ts';
import type { OrderStatus, ServiceOrder } from '../../../src/features/servicos/ordens.ts';

const SELECT = 'SELECT o.*, s.number AS sale_number FROM service_orders o LEFT JOIN sales s ON s.id = o.sale_id';
const toOrder = (r: Record<string, unknown>): ServiceOrder => ({
  id: String(r.id), number: Number(r.number), status: r.status as OrderStatus, customer: String(r.customer), phone: String(r.phone),
  technician: String(r.technician), description: String(r.description), items: JSON.parse(String(r.items)),
  saleId: (r.sale_id as string | null) ?? null, saleNumber: (r.sale_number as number | null) ?? null,
  createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
});

export function getOrder(db: Db, id: string): ServiceOrder | null {
  const r = db.prepare(SELECT + ' WHERE o.id = ?').get(id);
  return r ? toOrder(r) : null;
}

/** Em andamento sempre completas; encerradas, só as 50 mais recentes. */
export function listOrders(db: Db): ServiceOrder[] {
  const active = db.prepare(SELECT + " WHERE o.status IN ('aberta','concluida') ORDER BY o.number DESC").all();
  const closed = db.prepare(SELECT + " WHERE o.status IN ('faturada','cancelada') ORDER BY o.updated_at DESC, o.number DESC LIMIT 50").all();
  return [...active, ...closed].map(toOrder);
}

/** Chamado dentro da transação da venda: uma ordem só pode ser cobrada uma vez. */
export function billOrder(db: Db, orderId: string, saleId: string, now: number): void {
  const o = getOrder(db, orderId);
  check(o, 'Ordem de serviço não encontrada');
  check(o.status !== 'faturada', `A OS ${o.number} já foi cobrada na venda ${o.saleNumber}`);
  check(o.status === 'concluida', `A OS ${o.number} não está pronta para cobrar`);
  db.prepare("UPDATE service_orders SET status = 'faturada', sale_id = ?, updated_at = ? WHERE id = ?").run(saleId, now, orderId);
}

/** Venda cancelada: a ordem volta para a fila de cobrança. */
export function reopenOrderOfSale(db: Db, saleId: string, now: number): void {
  db.prepare("UPDATE service_orders SET status = 'concluida', sale_id = NULL, updated_at = ? WHERE sale_id = ?").run(now, saleId);
}
