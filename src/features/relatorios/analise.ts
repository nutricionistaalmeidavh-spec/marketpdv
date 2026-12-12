// Relatórios gerenciais a partir das vendas. Portado de POSPDV src/analytics-model.js e server/reports.js,
// sem as partes de restaurante (cozinha, garçom, entregador, gorjeta).
import { allocateCents } from '../financeiro/erros.ts';
import type { CivilDate } from '../financeiro/datas.ts';
import { PAY_LABEL, type PayMethod, type SaleRecord } from './tipos.ts';

const DAY = 86_400_000;

export interface Period {
  from: CivilDate;
  to: CivilDate; // inclusivo
}

/** Data civil da loja para um instante ISO. */
export function dayInStore(iso: string, timeZone = 'America/Sao_Paulo'): CivilDate {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(iso));
}

function hourInStore(iso: string, timeZone = 'America/Sao_Paulo'): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso)));
}

export function previousPeriod(p: Period): Period {
  const a = Date.parse(p.from + 'T00:00:00Z');
  const b = Date.parse(p.to + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) throw new Error('Período inválido');
  const iso = (n: number) => new Date(n).toISOString().slice(0, 10);
  return { from: iso(a - (b - a + DAY)), to: iso(a - DAY) };
}

export function inPeriod(sales: SaleRecord[], p: Period): SaleRecord[] {
  return sales.filter((s) => {
    const d = dayInStore(s.at);
    return d >= p.from && d <= p.to;
  });
}

export interface ProductRow {
  productId: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  qtyMilli: number;
  revenue: number; // líquido de desconto da venda
  cost: number; // soma dos custos conhecidos
  missingCost: number; // linhas sem custo
  margin: number | null; // null se faltar custo
  marginPct: number | null;
  share: number; // % da receita
  abc: 'A' | 'B' | 'C';
}

export interface GroupRow {
  key: string;
  label: string;
  count: number;
  revenue: number;
  cost: number;
  share: number;
}

export interface SalesReport {
  period: Period;
  count: number;
  cancelled: number;
  gross: number;
  discount: number;
  returned: number;
  revenue: number; // bruto - desconto - devoluções
  cost: number;
  missingCost: number;
  margin: number;
  ticket: number;
  fees: number;
  products: ProductRow[];
  categories: GroupRow[];
  operators: GroupRow[];
  payments: GroupRow[];
  days: { date: CivilDate; revenue: number; count: number; cost: number }[];
  /** [dia da semana 0=domingo][hora] = receita */
  heat: number[][];
}

/** Rateia o desconto da venda entre as linhas, proporcional ao bruto. */
export function netLines(sale: SaleRecord): { line: SaleRecord['lines'][number]; net: number }[] {
  const gross = sale.lines.map((l) => l.gross);
  const discounts = allocateCents(gross, sale.discount);
  return sale.lines.map((line, i) => ({ line, net: line.gross - discounts[i] }));
}

export function salesReport(all: SaleRecord[], period: Period): SalesReport {
  const scoped = inPeriod(all, period);
  const sales = scoped.filter((s) => s.status === 'concluida');
  const products = new Map<string, Omit<ProductRow, 'share' | 'abc' | 'margin' | 'marginPct'>>();
  const categories = new Map<string, GroupRow>();
  const operators = new Map<string, GroupRow>();
  const payments = new Map<string, GroupRow>();
  const days = new Map<string, { date: CivilDate; revenue: number; count: number; cost: number }>();
  const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  let gross = 0, discount = 0, returned = 0, cost = 0, missingCost = 0, fees = 0;

  const bump = (m: Map<string, GroupRow>, key: string, label: string, revenue: number, c: number, count = 1) => {
    const row = m.get(key) ?? { key, label, count: 0, revenue: 0, cost: 0, share: 0 };
    row.count += count;
    row.revenue += revenue;
    row.cost += c;
    m.set(key, row);
  };

  for (const s of sales) {
    const day = dayInStore(s.at);
    let saleCost = 0;
    gross += s.lines.reduce((n, l) => n + l.gross, 0);
    discount += s.discount;
    returned += s.returned ?? 0;
    const touched = new Set<string>();
    for (const { line, net } of netLines(s)) {
      const p = products.get(line.productId) ?? {
        productId: line.productId, code: line.code, name: line.name, category: line.category, unit: line.unit,
        qtyMilli: 0, revenue: 0, cost: 0, missingCost: 0,
      };
      const netAfter=net-(line.returnedNet??0);
      const costAfter=line.cost==null?null:Math.max(0,line.cost-(line.restockedCost??0));
      p.qtyMilli += line.qtyMilli-(line.returnedQtyMilli??0);
      p.revenue += netAfter;
      if (line.cost == null) {
        p.missingCost++;
        missingCost++;
      } else {
        p.cost += costAfter!;
        saleCost += costAfter!;
      }
      products.set(line.productId, p);
      bump(categories, line.category, line.category, netAfter, costAfter ?? 0, touched.has(line.category) ? 0 : 1);
      touched.add(line.category);
    }
    cost += saleCost;
    bump(operators, s.operator, s.operator, s.total-(s.returned??0), saleCost);
    const refunded={...s.refundedPayments};
    for (const pay of s.payments) {
      const off=Math.min(pay.amount,refunded[pay.method]??0);refunded[pay.method]=(refunded[pay.method]??0)-off;
      bump(payments, pay.method, PAY_LABEL[pay.method as PayMethod] ?? pay.method, pay.amount-off, 0);
      fees += pay.fee ?? 0;
    }
    const d = days.get(day) ?? { date: day, revenue: 0, count: 0, cost: 0 };
    d.revenue += s.total-(s.returned??0);
    d.count++;
    d.cost += saleCost;
    days.set(day, d);
    heat[new Date(day + 'T12:00:00Z').getUTCDay()][hourInStore(s.at)] += s.total-(s.returned??0);
  }

  const revenue = gross - discount - returned;
  const sorted = [...products.values()].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));
  const productTotal = sorted.reduce((n, p) => n + p.revenue, 0);
  let cumulative = 0;
  const productRows: ProductRow[] = sorted.map((p) => {
    const before = productTotal ? cumulative / productTotal : 0;
    cumulative += p.revenue;
    const margin = p.missingCost ? null : p.revenue - p.cost;
    return {
      ...p,
      margin,
      marginPct: margin == null || !p.revenue ? null : (100 * margin) / p.revenue,
      share: productTotal ? (100 * p.revenue) / productTotal : 0,
      abc: before < 0.8 ? 'A' : before < 0.95 ? 'B' : 'C',
    };
  });
  const finish = (m: Map<string, GroupRow>) => {
    const total = [...m.values()].reduce((n, r) => n + r.revenue, 0);
    return [...m.values()]
      .map((r) => ({ ...r, share: total ? (100 * r.revenue) / total : 0 }))
      .sort((a, b) => b.revenue - a.revenue);
  };

  return {
    period,
    count: sales.length,
    cancelled: scoped.length - sales.length,
    gross,
    discount,
    returned,
    revenue,
    cost,
    missingCost,
    margin: revenue - cost,
    ticket: sales.length ? Math.round(revenue / sales.length) : 0,
    fees,
    products: productRows,
    categories: finish(categories),
    operators: finish(operators),
    payments: finish(payments),
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    heat,
  };
}

/** Variação percentual com o período anterior; null quando não há base. */
export function variation(current: number, previous: number): number | null {
  if (!previous) return null;
  return (100 * (current - previous)) / Math.abs(previous);
}

export const formatQty = (milli: number, unit: string) =>
  unit === 'un' ? String(Math.round(milli / 1000)) : (milli / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 3 }) + ' ' + unit;
