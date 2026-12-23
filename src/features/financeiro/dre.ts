// DRE gerencial (regime de competência) com CMV. Não substitui a contabilidade.
// Receitas vêm das vendas; despesas vêm das contas a pagar pela competência, fora compras de mercadoria
// (já entram via CMV) e investimentos (não são despesa do período).
import { salesReport, type Period } from '../relatorios/analise.ts';
import type { SaleRecord } from '../relatorios/tipos.ts';
import type { Account } from './contas.ts';

export interface DreInput {
  sales: SaleRecord[];
  accounts: Account[];
  /** Perdas de estoque (vencimento, quebra) a custo, no período. */
  losses?: number;
  /** Custo das peças usadas em OS sem cobrança (garantia e contrato), por dia. */
  covered?: { date: string; cost: number }[];
  period: Period;
}

export interface DreLine {
  id: string;
  label: string;
  value: number;
  level: 0 | 1; // 0 = subtotal, 1 = linha de detalhe
  pct: number | null; // % sobre a receita líquida
}

export interface Dre {
  lines: DreLine[];
  revenue: number;
  result: number;
  missingCost: number;
  warnings: string[];
}

const inside = (d: string, p: Period) => d >= p.from && d <= p.to;

export function buildDre({ sales, accounts, losses = 0, covered = [], period }: DreInput): Dre {
  const r = salesReport(sales, period);
  const scoped = accounts.filter((a) => !a.cancelled && inside(a.competence, period));
  const sum = (pred: (a: Account) => boolean) => scoped.filter(pred).reduce((n, a) => n + a.amount, 0);
  const operating = sum((a) => a.kind === 'pagar' && a.category === 'operacional');
  const taxes = sum((a) => a.kind === 'pagar' && a.category === 'impostos');
  const otherExpenses = sum((a) => a.kind === 'pagar' && a.category === 'outros');
  const otherIncome = sum((a) => a.kind === 'receber' && (a.category === 'outras_receitas' || a.category === 'outros'));

  const netRevenue = r.gross - r.discount - r.returned;
  const warranty = covered.filter((c) => inside(c.date, period)).reduce((n, c) => n + c.cost, 0);
  const grossProfit = netRevenue - r.cost - losses - warranty;
  const result = grossProfit - r.fees - taxes - operating - otherExpenses + otherIncome;
  const pct = (v: number) => (netRevenue ? (100 * v) / netRevenue : null);
  const line = (id: string, label: string, raw: number, level: 0 | 1 = 1): DreLine => {
    const value = raw || 0; // evita "-R$ 0,00"
    return { id, label, value, level, pct: value ? pct(value) : netRevenue ? 0 : null };
  };

  const warnings: string[] = [];
  if (r.missingCost) warnings.push(r.missingCost + ' itens vendidos sem custo cadastrado: o CMV está subestimado.');
  if (scoped.some((a) => a.kind === 'pagar' && a.category === 'mercadoria'))
    warnings.push('Compras de mercadoria não entram como despesa: o custo aparece no CMV quando o produto é vendido.');

  return {
    lines: [
      line('bruta', 'Receita bruta de vendas', r.gross, 0),
      line('descontos', '(-) Descontos concedidos', -r.discount),
      line('devolucoes', '(-) Devoluções', -r.returned),
      line('liquida', 'Receita líquida', netRevenue, 0),
      line('cmv', '(-) CMV (custo das mercadorias vendidas)', -r.cost),
      line('perdas', '(-) Perdas de estoque', -losses),
      ...(warranty ? [line('garantia', '(-) Peças em garantia e contrato', -warranty)] : []),
      line('lucro_bruto', 'Lucro bruto', grossProfit, 0),
      line('taxas', '(-) Taxas de cartão', -r.fees),
      line('impostos', '(-) Impostos e taxas', -taxes),
      line('operacionais', '(-) Despesas operacionais', -operating),
      line('outras_despesas', '(-) Outras despesas', -otherExpenses),
      line('outras_receitas', '(+) Outras receitas', otherIncome),
      line('resultado', 'Resultado do período', result, 0),
    ],
    revenue: netRevenue,
    result,
    missingCost: r.missingCost,
    warnings,
  };
}
