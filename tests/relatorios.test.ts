import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayInStore, netLines, previousPeriod, salesReport, variation } from '../src/features/relatorios/analise.ts';
import { buildDatasets, parseSections } from '../src/features/relatorios/datasets.ts';
import { buildDre } from '../src/features/financeiro/dre.ts';
import { demoSales } from '../src/features/gestao/demo.ts';
import type { SaleRecord } from '../src/features/relatorios/tipos.ts';
import { safeCell, toPdf, toXlsx } from '../server/modules/relatorios/exportar.ts';
import ExcelJS from 'exceljs';

const line = (productId: string, gross: number, cost: number | null, category = 'Mercearia') => ({
  productId, code: productId, name: productId, category, qtyMilli: 1000, unit: 'un' as const, gross, cost,
});
const sale = (n: number, at: string, lines: SaleRecord['lines'], discount = 0, extra: Partial<SaleRecord> = {}): SaleRecord => {
  const total = lines.reduce((a, l) => a + l.gross, 0) - discount;
  return { id: 's' + n, number: n, at, operator: 'Ana', register: 'Caixa 01', customer: 'Consumidor final', status: 'concluida', lines, discount, total, payments: [{ method: 'pix', amount: total }], ...extra };
};

test('dia da loja usa o fuso de São Paulo', () => {
  assert.equal(dayInStore('2026-12-12T02:30:00Z'), '2026-12-11');
  assert.deepEqual(previousPeriod({ from: '2026-12-01', to: '2026-12-10' }), { from: '2026-11-21', to: '2026-11-30' });
});

test('desconto rateado nas linhas sem perder centavos', () => {
  const s = sale(1, '2026-12-11T15:00:00Z', [line('a', 1000, 500), line('b', 2000, 900)], 301);
  const nets = netLines(s).map((x) => x.net);
  assert.equal(nets[0] + nets[1], 2699);
});

test('relatório: totais, cancelamento, ABC, margem, grupos e mapa de calor', () => {
  const sales = [
    sale(1, '2026-12-10T13:00:00Z', [line('a', 8000, 4000), line('b', 1500, 1000, 'Bebidas')], 500),
    sale(2, '2026-12-10T14:00:00Z', [line('a', 8000, 4000), line('c', 500, null)], 0, { operator: 'João', payments: [{ method: 'credito', amount: 8500, fee: 200 }] }),
    sale(3, '2026-12-11T13:00:00Z', [line('a', 100000, 1)], 0, { status: 'cancelada' }),
    sale(4, '2026-11-30T13:00:00Z', [line('a', 9999, 1)]),
  ];
  const r = salesReport(sales, { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(r.count, 2);
  assert.equal(r.cancelled, 1);
  assert.equal(r.gross, 18000);
  assert.equal(r.revenue, 17500);
  assert.equal(r.cost, 9000);
  assert.equal(r.missingCost, 1);
  assert.equal(r.fees, 200);
  assert.equal(r.ticket, 8750);
  assert.deepEqual(r.products.map((p) => [p.productId, p.abc]), [['a', 'A'], ['b', 'B'], ['c', 'C']]);
  assert.equal(r.products.find((p) => p.productId === 'c')!.margin, null);
  assert.equal(r.products.reduce((n, p) => n + p.revenue, 0), 17500);
  assert.deepEqual(r.operators.map((o) => [o.label, o.revenue]), [['Ana', 9000], ['João', 8500]]);
  assert.deepEqual(r.payments.map((p) => p.key).sort(), ['credito', 'pix']);
  assert.equal(r.categories.find((c) => c.key === 'Mercearia')!.count, 2);
  assert.equal(r.days.length, 1);
  assert.equal(r.heat[4][10], 9000); // quinta-feira, 10h em Brasília
  assert.equal(variation(150, 100), 50);
  assert.equal(variation(1, 0), null);
});

test('seções de exportação validadas', () => {
  assert.equal(parseSections(null).length, 7);
  assert.deepEqual(parseSections('dre,produtos'), ['dre', 'produtos']);
  assert.throws(() => parseSections('dre,cozinha'), /inválida/);
  assert.equal(safeCell('=HYPERLINK("x")'), '\'=HYPERLINK("x")');
  assert.equal(safeCell('Arroz'), 'Arroz');
});

test('exporta XLSX e PDF legíveis com dados de demonstração', async () => {
  const sales = demoSales('2026-12-11', 30);
  const period = { from: '2026-11-12', to: '2026-12-11' };
  const r = salesReport(sales, period);
  const dre = buildDre({ sales, accounts: [], period });
  const ds = buildDatasets(r, dre);
  const meta = { store: 'Mercado Exemplo', title: 'Relatório gerencial', generatedAt: new Date('2026-12-11T15:00:00Z'), generatedBy: 'Ana' };
  const xlsx = await toXlsx(ds, meta);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Resumo do período', 'DRE gerencial', 'Produtos e curva ABC', 'Vendas por categoria', 'Vendas por operador', 'Formas de pagamento', 'Vendas por dia']);
  const prod = wb.getWorksheet('Produtos e curva ABC')!;
  assert.equal(prod.getRow(4).getCell(2).value, 'Produto');
  assert.equal(prod.getRow(5).getCell(5).value, r.products[0].revenue / 100);
  const pdf = await toPdf(ds, meta);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 5000);
});
