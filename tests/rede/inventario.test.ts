import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReceiving, closeInventory, consolidate, lookup, validateCount, type CountEntry } from '../../server/modules/rede/inventario.ts';

const products = [
  { id: 'p1', name: 'Arroz 5 kg', eans: ['7898505180014'], internalCode: '101', price: 2790, unit: 'un' as const },
  { id: 'p2', name: 'Banana', eans: [], internalCode: '2001', price: 699, unit: 'kg' as const },
  { id: 'p3', name: 'Inativo', eans: ['789000'], price: 100, unit: 'un' as const, active: false },
];
const stock = (id: string) => (id === 'p1' ? { qtyMilli: 4000, minMilli: 5000 } : id === 'p2' ? { qtyMilli: 12_500 } : null);
const e = (id: string, productId: string, qtyMilli: number, mode: 'somar' | 'definir' = 'somar', countedAt = 0): CountEntry => ({ id, productId, qtyMilli, mode, countedAt });

test('consulta de preço e estoque por EAN ou código interno', () => {
  const r = lookup(' 7898505180014 ', products, stock)!;
  assert.equal(r.name, 'Arroz 5 kg');
  assert.equal(r.low, true);
  assert.equal(lookup('2001', products, stock)!.stockMilli, 12_500);
  assert.equal(lookup('2001', products, stock)!.low, false);
  assert.equal(lookup('789000', products, stock), null, 'inativo não aparece');
  assert.equal(lookup('000', products, stock), null);
  assert.throws(() => lookup('<script>', products, stock), /Código inválido/);
});

test('contagem: bipagens somam, "definir" substitui, reenvio não duplica', () => {
  const total = consolidate([
    e('cmd-00001', 'p1', 1000, 'somar', 1),
    e('cmd-00002', 'p1', 1000, 'somar', 2),
    e('cmd-00002', 'p1', 1000, 'somar', 2),
    e('cmd-00003', 'p2', 3000, 'somar', 3),
    e('cmd-00004', 'p2', 2750, 'definir', 4),
  ]);
  assert.equal(total.get('p1'), 2000);
  assert.equal(total.get('p2'), 2750);
  assert.throws(() => validateCount(e('x', 'p1', 1)), /commandId/);
  assert.throws(() => validateCount(e('cmd-00009', 'p1', -1)), /Quantidade/);
  assert.throws(() => validateCount(e('cmd-00009', 'p1', 1.5)), /Quantidade/);
});

test('fechar inventário gera ajustes e não zera produto que ninguém contou', () => {
  const expected = new Map([['p1', 4000], ['p2', 12_500], ['p9', 3000]]);
  const entries = [e('cmd-00001', 'p1', 6000, 'definir'), e('cmd-00002', 'p2', 12_500, 'definir')];
  const r = closeInventory('inv-1', expected, entries);
  assert.deepEqual(r.naoContados, ['p9']);
  assert.deepEqual(r.adjustments, [{ type: 'ajuste', productId: 'p1', qtyMilli: 2000, reason: 'inventario', reference: 'inv-1' }]);
  const z = closeInventory('inv-1', expected, entries, { zerarNaoContados: true });
  assert.deepEqual(z.naoContados, []);
  assert.deepEqual(z.adjustments.map((a) => [a.productId, a.qtyMilli]), [['p9', -3000], ['p1', 2000]]);
});

test('conferência de recebimento aponta falta, sobra e item não pedido', () => {
  const ordered = new Map([['p1', 10_000], ['p2', 5000], ['p4', 2000], ['p5', 1000]]);
  const r = checkReceiving(ordered, [
    e('cmd-00001', 'p1', 10_000, 'definir'),
    e('cmd-00002', 'p2', 4000, 'definir'),
    e('cmd-00003', 'p4', 3000, 'definir'),
    e('cmd-00004', 'p7', 1000),
  ]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.lines.map((l) => [l.productId, l.status]), [
    ['p7', 'nao_pedido'], ['p4', 'sobrando'], ['p2', 'faltando'], ['p5', 'nao_conferido'], ['p1', 'ok'],
  ]);
  assert.equal(checkReceiving(new Map([['p1', 1000]]), [e('cmd-00001', 'p1', 1000)]).ok, true);
});
