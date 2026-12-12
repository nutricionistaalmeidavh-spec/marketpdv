import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeScaleLabel, encodeScaleLabel, isValidGtin } from '../../src/features/catalog/barcode.ts';
import { resolveScan, upsertProduct, validateProduct, type CatalogProduct } from '../../src/features/catalog/products.ts';
import { applyImport, exportCsv, parseCsv, previewImport } from '../../src/features/catalog/csv.ts';
import { adjustTo, balance, emptyStock, issue, issueSale, lotBalances, planFefo, receive, stockAlerts } from '../../src/features/stock/ledger.ts';

const arroz: CatalogProduct = { id: 'arroz', code: '1001', eans: ['7891000315507'], name: 'Arroz 5 kg', detail: '5 kg', category: 'mercearia', price: 2790, cost: 2100, unit: 'un', minStock: 10000, active: true, tracksLots: true };
const banana: CatalogProduct = { id: 'banana', code: '00042', eans: [], name: 'Banana prata', detail: 'kg', category: 'hortifruti', price: 699, cost: 300, unit: 'kg', minStock: 0, active: true };

test('GTIN e etiqueta de balança', () => {
  assert.ok(isValidGtin('7891000315507'));
  assert.ok(!isValidGtin('7891000315508'));
  const label = encodeScaleLabel('42', 1250);
  assert.equal(label.length, 13);
  assert.deepEqual(decodeScaleLabel(label), { plu: '00042', grams: 1250 });
  assert.deepEqual(decodeScaleLabel(label, 'price'), { plu: '00042', cents: 1250 });
});

test('cadastro valida EAN, código único e PLU de balança', () => {
  let cat = upsertProduct([], arroz);
  cat = upsertProduct(cat, banana);
  assert.throws(() => validateProduct({ ...arroz, id: 'x', code: '1002' }, cat), /já pertence/);
  assert.throws(() => validateProduct({ ...arroz, eans: ['7891000315508'] }, []), /dígito/);
  assert.throws(() => validateProduct({ ...banana, code: 'BAN' }, []), /PLU/);
  assert.equal(resolveScan(cat, '7891000315507')?.product.id, 'arroz');
  assert.equal(resolveScan(cat, '1001')?.qty, 1000);
  const hit = resolveScan(cat, encodeScaleLabel('42', 1500));
  assert.deepEqual([hit?.product.id, hit?.qty], ['banana', 1500]);
  const byPrice = resolveScan(cat, encodeScaleLabel('42', 699), 'price');
  assert.equal(byPrice?.qty, 1000);
  assert.equal(resolveScan(cat, '999'), null);
});

test('CSV com prévia, erro por linha e exportação', () => {
  assert.deepEqual(parseCsv('a;"b;c";"d ""e"""\n1;2;3'), [['a', 'b;c', 'd "e"'], ['1', '2', '3']]);
  const csv = 'codigo;nome;categoria;preco;eans;unidade\n2001;Feijão 1 kg;mercearia;8,49;7896006711117;un\n2002;Sem preço;mercearia;abc;;un\n1001;Arroz 5 kg tipo 1;mercearia;28,90;;un\n';
  const prev = previewImport(csv, [arroz]);
  assert.equal(prev[0].action, 'novo');
  assert.match(prev[1].error!, /Preço/);
  assert.equal(prev[2].action, 'atualizar');
  assert.throws(() => applyImport(prev, [arroz]), /Corrija 1/);
  const ok = applyImport(prev.filter((l) => !l.error), [arroz]);
  assert.equal(ok.find((p) => p.id === 'arroz')?.price, 2890);
  const out = exportCsv(ok);
  assert.ok(out.startsWith('sku;codigo;eans'));
  assert.equal(previewImport(out, ok).every((l) => l.action === 'atualizar'), true);
});

test('estoque: custo médio, FEFO, lote vencido fica de fora e alertas', () => {
  let s = emptyStock();
  s = receive(s, { id: 'e1', sku: 'arroz', qty: 10000, unitCost: 2000, lot: { lot: 'A', expires: '2026-12-15' } }, 1);
  s = receive(s, { id: 'e2', sku: 'arroz', qty: 10000, unitCost: 2200, lot: { lot: 'B', expires: '2027-03-01' } }, 2);
  s = receive(s, { id: 'e3', sku: 'arroz', qty: 5000, unitCost: 2100, lot: { lot: 'V', expires: '2026-12-01' } }, 3);
  assert.equal(s.avgCost.arroz, 2100);
  assert.equal(balance(s, 'arroz'), 25000);
  const plan = planFefo(s, 'arroz', 12000, '2026-12-11');
  assert.deepEqual(plan.allocations.map((a) => [a.lot, a.qty]), [['A', 10000], ['B', 2000]]);
  const r = issueSale(s, 'v1', [{ sku: 'arroz', qty: 12000 }], '2026-12-11', 4);
  s = r.book;
  assert.deepEqual(r.shortages, []);
  assert.deepEqual(lotBalances(s, 'arroz').map((l) => [l.lot, l.qty]), [['V', 5000], ['A', 0], ['B', 8000]]);
  // pede mais do que o válido: falta vira alerta, não bloqueia a venda
  const big = issueSale(s, 'v2', [{ sku: 'arroz', qty: 9000 }], '2026-12-11', 5);
  assert.deepEqual(big.shortages, [{ sku: 'arroz', qty: 1000 }]);
  // descarte do lote vencido
  const vencido = lotBalances(s, 'arroz').find((l) => l.lot === 'V')!;
  s = issue(s, { id: 'p1', sku: 'arroz', qty: 5000, kind: 'perda', reason: 'Vencido', lotId: vencido.id }, '2026-12-11', 6).book;
  s = adjustTo(s, { id: 'aj1', sku: 'arroz', counted: 7000, reason: 'Inventário' }, 7);
  assert.equal(balance(s, 'arroz'), 7000);
  const alerts = stockAlerts(s, [arroz], '2026-12-11');
  assert.ok(alerts.some((a) => a.kind === 'abaixo_minimo'));
  const soon = stockAlerts(receive(s, { id: 'e4', sku: 'arroz', qty: 1000, unitCost: 1, lot: { lot: 'C', expires: '2026-12-14' } }, 8), [arroz], '2026-12-11');
  assert.ok(soon.some((a) => a.kind === 'vence_logo'));
});
