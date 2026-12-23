// Lucro por OS e comissão do técnico. Peça: custo real da saída do estoque. Serviço: custo do cadastro.
import { randomUUID } from 'node:crypto';
import type { Db } from '../../db.ts';
import { bps } from '../comissoes/comissao.ts';
import { loadCatalog, loadStockSnapshot } from '../p1/repo.ts';
import { getOrder } from './repo.ts';
import { lineValue, partStates, type ServiceOrder } from '../../../src/features/servicos/ordens.ts';
import { allocateCents, localDate, proportion } from '../../../src/features/shared/rules.ts';
import type { OrderProfit, OrderProfitRow, Technician, TechnicianPay } from '../../../src/features/servicos/lucro.ts';

type Row = Record<string, any>;
export const listTechnicians = (db: Db): Technician[] => (db.prepare('SELECT * FROM technicians ORDER BY active DESC, name COLLATE NOCASE').all() as Row[]).map((r) => ({ id: r.id, name: r.name, serviceBps: r.service_bps, partsBps: r.parts_bps, active: r.active === 1 }));
/** Quem executou: o técnico da OS ou, se a loja não preencheu, quem atendeu pelo celular. */
export const technicianOf = (o: Pick<ServiceOrder, 'technician' | 'field'>) => (o.technician || o.field?.technician || '').trim();
const rateOf = (db: Db, name: string) => (name ? (db.prepare('SELECT * FROM technicians WHERE name = ? COLLATE NOCASE AND active = 1').get(name) as Row | undefined) : undefined);
const share = (t: Row | undefined, service: number, parts: number) => (t ? bps(service, t.service_bps) + bps(parts, t.parts_bps) : 0);

/** Na transação da venda. `lines`: itens da OS com o valor já descontado. */
export function payTechnician(db: Db, o: ServiceOrder, saleId: string, lines: { service: boolean; net: number }[], now: number): void {
  const t = rateOf(db, technicianOf(o)), sum = (s: boolean) => lines.filter((l) => l.service === s).reduce((n, l) => n + l.net, 0), service = sum(true), parts = sum(false), amount = share(t, service, parts);
  if (!t || !amount) return;
  db.prepare("INSERT INTO technician_commissions(id,technician_id,order_id,sale_id,kind,service_cents,parts_cents,service_bps,parts_bps,amount_cents,created_at) VALUES(?,?,?,?,'servico',?,?,?,?,?,?)").run(randomUUID(), t.id, o.id, saleId, service, parts, t.service_bps, t.parts_bps, amount, now);
}
/** Devolução ou cancelamento. Sem `lines`, estorna tudo o que resta. Nunca passa do que foi lançado. */
export function reverseTechnician(db: Db, saleId: string, reference: string, lines: { sku: string; amount: number }[] | null, now: number): void {
  const first = db.prepare("SELECT * FROM technician_commissions WHERE sale_id = ? AND kind = 'servico'").get(saleId) as Row | undefined;
  if (!first) return;
  const left = db.prepare('SELECT SUM(service_cents) s, SUM(parts_cents) p, SUM(amount_cents) a FROM technician_commissions WHERE sale_id = ?').get(saleId) as Row;
  let service = left.s as number, parts = left.p as number;
  if (lines) {
    const items = new Set((JSON.parse((db.prepare('SELECT items FROM service_orders WHERE id = ?').get(first.order_id) as Row).items) as { productId: string }[]).map((i) => i.productId));
    const kind = new Map(loadCatalog(db, lines.map((l) => l.sku)).map((p) => [p.id, !!p.service])), sum = (s: boolean) => lines.filter((l) => items.has(l.sku) && kind.get(l.sku) === s).reduce((n, l) => n + l.amount, 0);
    service = Math.min(service, sum(true)); parts = Math.min(parts, sum(false));
  }
  // Devolveu tudo: fecha em zero, sem sobrar centavo de arredondamento.
  const amount = service === left.s && parts === left.p ? left.a : Math.min(left.a, bps(service, first.service_bps) + bps(parts, first.parts_bps));
  if (amount <= 0) return;
  db.prepare("INSERT INTO technician_commissions(id,technician_id,order_id,sale_id,kind,service_cents,parts_cents,service_bps,parts_bps,amount_cents,reference,created_at) VALUES(?,?,?,?,'estorno',?,?,?,?,?,?,?)").run(randomUUID(), first.technician_id, first.order_id, saleId, -service, -parts, first.service_bps, first.parts_bps, -amount, reference, now);
}
export function technicianPay(db: Db, from: number, to: number): TechnicianPay[] {
  const rows = db.prepare(`SELECT c.*, t.name, o.number, o.customer FROM technician_commissions c JOIN technicians t ON t.id = c.technician_id JOIN service_orders o ON o.id = c.order_id
    WHERE c.created_at >= ? AND c.created_at < ? ORDER BY c.created_at, c.rowid`).all(from, to) as Row[], out = new Map<string, TechnicianPay>();
  for (const r of rows) {
    const t: TechnicianPay = out.get(r.technician_id) ?? { id: r.technician_id, name: r.name, service: 0, parts: 0, amount: 0, entries: [] };
    t.service += r.service_cents; t.parts += r.parts_cents; t.amount += r.amount_cents;
    t.entries.push({ number: r.number, customer: r.customer, date: localDate(r.created_at), reversal: r.kind === 'estorno', amount: r.amount_cents });
    out.set(r.technician_id, t);
  }
  return [...out.values()].sort((a, b) => b.amount - a.amount);
}

/** Custo das peças que saíram pela OS, já sem o que voltou. */
const issuedCost = (db: Db, orderId: string) => db.prepare("SELECT COALESCE(-SUM(qty * unit_cost), 0) / 1000.0 AS cost, COALESCE(MAX(unit_cost <= 0), 0) AS missing FROM stock_moves WHERE ref = ?").get('os:' + orderId) as { cost: number; missing: number };

/** `estimated`: ainda não cobrada; o que falta sair do estoque entra pelo custo médio de hoje. */
export function orderProfit(db: Db, o: ServiceOrder): OrderProfit {
  const catalog = new Map(loadCatalog(db, [...new Set([...o.items.map((i) => i.productId), ...o.parts.map((p) => p.sku)])]).map((p) => [p.id, p])), isService = (id: string) => !!catalog.get(id)?.service;
  const issued = issuedCost(db, o.id);
  let parts = issued.cost, missing = issued.missing === 1, labor = 0, value = o.total, commission = 0;
  if (o.status !== 'faturada') {
    const left = partStates(o, (id) => !!catalog.get(id) && !isService(id)).filter((s) => s.left > 0), avg = loadStockSnapshot(db, left.map((s) => s.sku)).avgCost;
    for (const s of left) { const c = avg[s.sku] ?? catalog.get(s.sku)?.cost ?? 0; if (!c) missing = true; parts += (c * s.left) / 1000; }
    for (const i of o.items) if (isService(i.productId)) labor += lineValue(catalog.get(i.productId)!.cost, i.qty);
    if (o.total > 0) { const g = o.items.map((i) => lineValue(i.price, i.qty)), d = allocateCents(g, o.discount), net = (s: boolean) => o.items.reduce((n, i, k) => n + (isService(i.productId) === s ? g[k] - d[k] : 0), 0); commission = share(rateOf(db, technicianOf(o)), net(true), net(false)); }
  } else if (o.saleId) {
    // A venda pode ter itens além da OS: só a parte dela conta.
    const items = db.prepare('SELECT line, product_id, qty, total, cost_snapshot FROM sale_items WHERE sale_id = ? ORDER BY line').all(o.saleId) as Row[], sale = db.prepare('SELECT discount FROM sales WHERE id = ?').get(o.saleId) as Row;
    const gross = items.map((i) => i.total as number), off = sale.discount ? allocateCents(gross, sale.discount) : gross.map(() => 0), mine = new Set(o.items.map((i) => i.productId)), back = new Map<string, number>();
    for (const r of db.prepare('SELECT lines FROM sale_returns WHERE sale_id = ?').all(o.saleId) as Row[]) for (const l of JSON.parse(r.lines) as { itemId: string; amount: number }[]) back.set(l.itemId, (back.get(l.itemId) ?? 0) + l.amount);
    const net = items.map((i, n) => gross[n] - off[n] - (back.get(String(i.line)) ?? 0)), all = net.reduce((n, v) => n + v, 0);
    value = items.reduce((n, i, k) => n + (mine.has(i.product_id) ? net[k] : 0), 0);
    for (const i of items) if (mine.has(i.product_id) && isService(i.product_id)) labor += i.cost_snapshot ?? 0;
    const seller = (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) n FROM commission_entries WHERE sale_id = ?').get(o.saleId) as Row).n as number;
    commission = (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) n FROM technician_commissions WHERE sale_id = ?').get(o.saleId) as Row).n + (all > 0 && seller > 0 ? proportion(seller, Math.max(0, value), all) : 0);
  }
  parts = Math.round(parts);
  return { value, parts, labor, commission, profit: value - parts - labor - commission, missingCost: missing, estimated: o.status !== 'faturada' };
}

/** OS encerradas no período: cobradas pela data da venda, sem cobrança pela data da conclusão. */
export function profitReport(db: Db, from: number, to: number): OrderProfitRow[] {
  const ids = db.prepare(`SELECT o.id, COALESCE(s.created_at, o.completed_at) AS at FROM service_orders o LEFT JOIN sales s ON s.id = o.sale_id
    WHERE o.status = 'faturada' AND COALESCE(s.created_at, o.completed_at) >= ? AND COALESCE(s.created_at, o.completed_at) < ? ORDER BY at DESC, o.number DESC LIMIT 2000`).all(from, to) as { id: string; at: number }[];
  return ids.map(({ id, at }) => { const o = getOrder(db, id)!; return { ...orderProfit(db, o), id, number: o.number, customer: o.customer, technician: technicianOf(o), coverage: o.coverage, date: localDate(at) }; });
}
/** Peças usadas em OS sem cobrança (garantia e contrato): custo que nenhuma venda mostra. */
export function coveredCosts(db: Db, from: number, to: number): { date: string; cost: number }[] {
  return (db.prepare(`SELECT o.completed_at AS at, -SUM(m.qty * m.unit_cost) / 1000.0 AS cost FROM service_orders o JOIN stock_moves m ON m.ref = 'os:' || o.id
    WHERE o.status = 'faturada' AND o.sale_id IS NULL AND o.completed_at >= ? AND o.completed_at < ? GROUP BY o.id`).all(from, to) as { at: number; cost: number }[]).filter((r) => r.cost > 0).map((r) => ({ date: localDate(r.at), cost: Math.round(r.cost) }));
}
