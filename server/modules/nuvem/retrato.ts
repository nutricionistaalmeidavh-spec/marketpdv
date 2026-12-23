// Retrato da loja para o app do dono. Cada assunto é um documento completo e pequeno: reenviar troca, nunca soma.
// O formato é conferido do outro lado (Rastreio-Frota, core/loja.ts).
import type { Db } from '../../db.ts';
import { loadCatalog, readShiftSummary } from '../p1/repo.ts';
import { loadFinanceAccounts } from '../financeiro/repo.ts';
import { loadSales } from '../relatorios/vendas.ts';
import { approvalsOn, fieldOn, fieldOutbox } from '../servicos/campo.ts';
import { listOrders, orderRules, reservedBySku } from '../servicos/repo.ts';
import { coveredCosts, orderProfit } from '../servicos/lucro.ts';
import { pendingApprovals } from '../../approvals.ts';
import { balanceOf } from '../../../src/features/financeiro/contas.ts';
import { buildDre } from '../../../src/features/financeiro/dre.ts';
import { salesReport } from '../../../src/features/relatorios/analise.ts';
import { localDate } from '../../../src/features/shared/rules.ts';
import { lineValue, ORDER_LABEL, requiredToAuthorize, type ServiceOrder } from '../../../src/features/servicos/ordens.ts';

const DAY = 86_400_000, PAGE = 300;
type Row = Record<string, any>;
const short = (s: string, n = 200) => s.slice(0, n);
export const monthOfDay = (day: string) => day.slice(0, 7);
export function previousMonths(month: string, count: number): string[] {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
}

function cash(db: Db) {
  const names = new Map((db.prepare('SELECT id,name FROM users').all() as Row[]).map((u) => [u.id, u.name]));
  const open = db.prepare('SELECT * FROM cash_shifts WHERE closed_at IS NULL ORDER BY opened_at LIMIT 50').all() as Row[];
  const closed = db.prepare('SELECT * FROM cash_shifts WHERE closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 15').all() as Row[];
  return {
    abertos: open.map((s) => { const r = readShiftSummary(db, { id: s.id, opening: s.opening } as Parameters<typeof readShiftSummary>[1]); return { operador: short(names.get(s.operator_id) ?? 'Operador'), desde: s.opened_at, vendas: r.sales, dinheiro: r.expectedCash, formas: r.byMethod }; }),
    fechados: closed.map((s) => ({ id: s.id, operador: short(names.get(s.operator_id) ?? 'Operador'), em: s.closed_at, esperado: s.expected ?? 0, contado: s.counted ?? 0, diferenca: s.difference ?? 0 })),
  };
}
function accounts(all: ReturnType<typeof loadFinanceAccounts>, today: string) {
  const side = (kind: 'pagar' | 'receber') => {
    const open = all.filter((a) => a.kind === kind && !a.cancelled).map((a) => ({ a, left: balanceOf(a) })).filter((x) => x.left > 0).sort((x, y) => x.a.due.localeCompare(y.a.due));
    return { total: open.reduce((n, x) => n + x.left, 0), vencidas: open.filter((x) => x.a.due < today).reduce((n, x) => n + x.left, 0), lista: open.slice(0, 300).map(({ a, left }) => ({ id: short(a.id, 80), nome: short(a.name), quem: short(a.party), vence: a.due, falta: left })) };
  };
  return { pagar: side('pagar'), receber: side('receber') };
}
/** Orçamento aberto para o dono decidir: itens, desconto e o lucro que fica. */
function quote(db: Db, o: ServiceOrder) {
  const names = new Map(loadCatalog(db, o.items.map((i) => i.productId)).map((p) => [p.id, p])), p = orderProfit(db, o);
  return {
    itens: o.items.slice(0, 40).map((i) => ({ nome: short([names.get(i.productId)?.name, names.get(i.productId)?.detail].filter(Boolean).join(' ')), qtd: i.qty, valor: lineValue(i.price, i.qty) })),
    desconto: o.discount, lucro: p.profit, semCusto: p.missingCost, falta: Math.max(0, requiredToAuthorize(orderRules(db), o.total) - o.paid),
  };
}
const approvals = (db: Db, now: number) => ({ itens: pendingApprovals(db, now).map((a) => ({ id: a.id, quem: short(a.userName), motivo: short(a.reason, 300), dados: a.detail.slice(0, 8).map(([nome, valor]) => ({ nome: short(nome, 40), valor: short(valor, 300) })), em: a.createdAt, vence: a.expiresAt })) });
function orders(db: Db, quotes: boolean) {
  const open = listOrders(db).filter((o) => o.status !== 'faturada' && o.status !== 'cancelada'), charge = open.filter((o) => o.status === 'concluida');
  return { abertas: open.length, cobrar: charge.length, valorCobrar: charge.reduce((n, o) => n + o.total - o.paid, 0), sinal: open.reduce((n, o) => n + o.paid, 0), lista: open.slice(0, 100).map((o) => ({ id: o.id, numero: o.number, cliente: short(o.customer), servico: short(o.description), situacao: ORDER_LABEL[o.status], tecnico: o.technician, quando: o.scheduledAt, agendavel: o.status !== 'concluida', total: o.total, falta: o.total - o.paid, ...(quotes && o.status === 'orcamento' && o.items.length ? { orcamento: quote(db, o) } : {}) })) };
}
function stock(db: Db): Record<string, unknown> {
  const reserved = reservedBySku(db), qty = new Map((db.prepare('SELECT sku, SUM(qty) q FROM stock_balance GROUP BY sku').all() as Row[]).map((r) => [r.sku, r.q as number]));
  const items = loadCatalog(db).filter((p) => p.active && !p.service).map((p) => ({ id: short(p.id, 80), codigo: short(p.code), nome: short([p.name, p.detail].filter(Boolean).join(' ')), un: p.unit, prateleira: qty.get(p.id) ?? 0, reservado: reserved.get(p.id) ?? 0, minimo: p.minStock }));
  const pages = Math.max(1, Math.ceil(items.length / PAGE)), out: Record<string, unknown> = {};
  for (let i = 0; i < pages; i++) out['estoque:' + i] = { paginas: pages, itens: items.slice(i * PAGE, (i + 1) * PAGE) };
  out.estoque_baixo = { itens: items.filter((i) => i.minimo > 0 && i.prateleira - i.reservado < i.minimo).slice(0, 300).map((i) => ({ id: i.id, nome: i.nome, disponivel: i.prateleira - i.reservado, minimo: i.minimo })) };
  return out;
}
function month(db: Db, m: string, accountsAll: ReturnType<typeof loadFinanceAccounts>): Record<string, unknown> {
  const [y, n] = m.split('-').map(Number), last = new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10), period = { from: m + '-01', to: last };
  const sales = loadSales(db, Date.parse(period.from) - DAY, Date.parse(last) + 2 * DAY), r = salesReport(sales, period), dre = buildDre({ sales, accounts: accountsAll, covered: coveredCosts(db, Date.parse(period.from) - DAY, Date.parse(last) + 2 * DAY), period });
  const out: Record<string, unknown> = {};
  out['vendas:' + m] = {
    total: r.revenue, custo: r.cost, semCusto: r.missingCost, quantidade: r.count,
    dias: r.days.filter((d) => d.date >= period.from && d.date <= period.to).slice(0, 31).map((d) => ({ dia: d.date, total: d.revenue, quantidade: d.count })),
    formas: r.payments.map((p) => ({ nome: short(p.label), total: p.revenue })).slice(0, 12),
    produtos: [...r.products].sort((a, b) => b.revenue - a.revenue).slice(0, 20).map((p) => ({ nome: short(p.name), total: p.revenue, qtd: p.qtyMilli })),
  };
  if (r.count || dre.lines.some((l) => l.value)) out['resultado:' + m] = { linhas: dre.lines.map((l) => ({ id: l.id, nome: l.label, valor: Math.round(l.value), nivel: l.level })), avisos: dre.warnings.map((w) => w.slice(0, 300)) };
  return out;
}

/** `months`: quantos meses refazer. Entre um mês e outro devolve a vez, para não segurar o caixa. */
export async function snapshot(db: Db, now: number, months: number): Promise<Record<string, unknown>> {
  const today = localDate(now), all = loadFinanceAccounts(db), out: Record<string, unknown> = { caixa: cash(db), contas: accounts(all, today), os: orders(db, approvalsOn(db)), ...(approvalsOn(db) ? { aprovacoes: approvals(db, now) } : {}), ...(fieldOn(db) ? { campo: fieldOutbox(db, now) } : {}), ...stock(db) };
  for (const m of previousMonths(monthOfDay(today), months)) { await new Promise((r) => setImmediate(r)); if (!db.isOpen) break; Object.assign(out, month(db, m, all)); }
  return out;
}
