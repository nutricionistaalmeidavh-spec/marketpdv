// Tabelas prontas para exportação (PDF e XLSX usam as mesmas). Valores monetários seguem em centavos;
// quem exporta converte para reais e formata.
import { formatDateBR } from '../financeiro/datas.ts';
import type { Dre } from '../financeiro/dre.ts';
import { formatQty, type SalesReport } from './analise.ts';

export type CellKind = 'text' | 'money' | 'number' | 'percent';

export interface Dataset {
  id: string;
  title: string;
  columns: { label: string; kind: CellKind }[];
  rows: (string | number | null)[][];
  note?: string;
}

export const SECTIONS = ['resumo', 'dre', 'produtos', 'categorias', 'operadores', 'pagamentos', 'dias'] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABEL: Record<Section, string> = {
  resumo: 'Resumo',
  dre: 'DRE gerencial',
  produtos: 'Produtos e curva ABC',
  categorias: 'Categorias',
  operadores: 'Operadores',
  pagamentos: 'Formas de pagamento',
  dias: 'Vendas por dia',
};

export function parseSections(value: string | null | undefined): Section[] {
  if (!value) return [...SECTIONS];
  const list = [...new Set(value.split(','))];
  if (list.some((s) => !(SECTIONS as readonly string[]).includes(s))) throw new Error('Seção de relatório inválida');
  return list as Section[];
}

const group = (title: string, id: Section, rows: SalesReport['categories'], first: string): Dataset => ({
  id,
  title,
  columns: [
    { label: first, kind: 'text' },
    { label: 'Vendas', kind: 'number' },
    { label: 'Receita', kind: 'money' },
    { label: 'Participação', kind: 'percent' },
  ],
  rows: rows.map((r) => [r.label, r.count, r.revenue, r.share]),
});

export function buildDatasets(r: SalesReport, dre: Dre | null, sections: Section[] = [...SECTIONS]): Dataset[] {
  const all: Record<Section, () => Dataset | null> = {
    resumo: () => ({
      id: 'resumo',
      title: 'Resumo do período',
      columns: [{ label: 'Indicador', kind: 'text' }, { label: 'Valor', kind: 'text' }],
      rows: [
        ['Período', formatDateBR(r.period.from) + ' a ' + formatDateBR(r.period.to)],
        ['Vendas concluídas', String(r.count)],
        ['Vendas canceladas', String(r.cancelled)],
      ],
      note: r.missingCost ? r.missingCost + ' itens sem custo cadastrado; margem e CMV ficam subestimados.' : undefined,
    }),
    dre: () =>
      dre && {
        id: 'dre',
        title: 'DRE gerencial',
        columns: [{ label: 'Conta', kind: 'text' }, { label: 'Valor', kind: 'money' }, { label: '% receita líquida', kind: 'percent' }],
        rows: dre.lines.map((l) => [l.label, l.value, l.pct]),
        note: 'Regime de competência. Resultado gerencial, não substitui a contabilidade.',
      },
    produtos: () => ({
      id: 'produtos',
      title: 'Produtos e curva ABC',
      columns: [
        { label: 'Código', kind: 'text' },
        { label: 'Produto', kind: 'text' },
        { label: 'Categoria', kind: 'text' },
        { label: 'Quantidade', kind: 'text' },
        { label: 'Receita', kind: 'money' },
        { label: 'Custo', kind: 'money' },
        { label: 'Margem', kind: 'money' },
        { label: 'Margem %', kind: 'percent' },
        { label: 'Part. %', kind: 'percent' },
        { label: 'ABC', kind: 'text' },
      ],
      rows: r.products.map((p) => [p.code, p.name, p.category, formatQty(p.qtyMilli, p.unit), p.revenue, p.cost, p.margin, p.marginPct, p.share, p.abc]),
    }),
    categorias: () => group('Vendas por categoria', 'categorias', r.categories, 'Categoria'),
    operadores: () => group('Vendas por operador', 'operadores', r.operators, 'Operador'),
    pagamentos: () => group('Formas de pagamento', 'pagamentos', r.payments, 'Forma'),
    dias: () => ({
      id: 'dias',
      title: 'Vendas por dia',
      columns: [
        { label: 'Data', kind: 'text' },
        { label: 'Vendas', kind: 'number' },
        { label: 'Faturamento', kind: 'money' },
        { label: 'CMV', kind: 'money' },
      ],
      rows: r.days.map((d) => [formatDateBR(d.date), d.count, d.revenue, d.cost]),
    }),
  };
  const out: Dataset[] = [];
  for (const s of sections) {
    const d = all[s]();
    if (d) out.push(d);
  }
  const resumo = out.find((d) => d.id === 'resumo');
  if (resumo) {
    const money = (v: number) => (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
    resumo.rows.push(
      ['Receita bruta', money(r.gross)],
      ['Descontos', money(r.discount)],
      ['Devoluções', money(r.returned)],
      ['Receita líquida', money(r.revenue)],
      ['CMV', money(r.cost)],
      ['Margem bruta', money(r.margin)],
      ['Ticket médio', money(r.ticket)],
    );
  }
  return out;
}
