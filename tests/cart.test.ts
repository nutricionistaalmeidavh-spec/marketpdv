import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addItem, change, computeTotals, newSale, removeItem, setDiscount, setQty } from '../src/domain/cart.ts';
import { formatBRL, parseBRL } from '../src/domain/money.ts';
import { filterProducts, findByEan } from '../src/domain/search.ts';
import { CATALOG_BY_ID, PRODUCTS } from '../src/data/catalog.ts';

test('venda da imagem soma R$ 54,96 com 5 itens', () => {
  let s = newSale(154);
  s = addItem(s, 'p01');
  s = addItem(s, 'p03');
  s = addItem(s, 'p02', 2);
  s = addItem(s, 'p06');
  const t = computeTotals(s, CATALOG_BY_ID);
  assert.equal(t.itemCount, 5);
  assert.equal(t.subtotal, 5496);
  assert.equal(formatBRL(t.total), 'R$ 54,96');
});

test('adicionar o mesmo produto incrementa a quantidade', () => {
  const s = addItem(addItem(newSale(1), 'p01'), 'p01');
  assert.deepEqual(s.lines, [{ productId: 'p01', qty: 2 }]);
});

test('quantidade zero remove; remover tira a linha', () => {
  let s = addItem(addItem(newSale(1), 'p01'), 'p02');
  s = setQty(s, 'p01', 0);
  assert.deepEqual(s.lines.map((l) => l.productId), ['p02']);
  s = removeItem(s, 'p02');
  assert.equal(s.lines.length, 0);
});

test('desconto em valor e em percentual, limitado ao subtotal', () => {
  const base = addItem(newSale(1), 'p03'); // 27,90
  assert.equal(computeTotals(setDiscount(base, { kind: 'value', cents: 390 }), CATALOG_BY_ID).total, 2400);
  assert.equal(computeTotals(setDiscount(base, { kind: 'percent', percent: 10 }), CATALOG_BY_ID).discount, 279);
  assert.equal(computeTotals(setDiscount(base, { kind: 'value', cents: 99999 }), CATALOG_BY_ID).total, 0);
});

test('troco', () => {
  assert.equal(change(5496, 6000), 504);
  assert.equal(change(5496, 5000), null);
});

test('parseBRL', () => {
  assert.equal(parseBRL('12,50'), 1250);
  assert.equal(parseBRL('R$ 1.234,5'), 123450);
  assert.equal(parseBRL('abc'), null);
});

test('busca por EAN, nome sem acento e categoria', () => {
  assert.equal(findByEan(PRODUCTS, ' 7891000243218 ')?.id, 'p01');
  assert.equal(filterProducts(PRODUCTS, { category: 'todos', query: 'feijao', sort: 'nome' })[0].id, 'p04');
  const frios = filterProducts(PRODUCTS, { category: 'frios', query: '', sort: 'menor-preco' });
  assert.ok(frios.every((p) => p.category === 'frios'));
  assert.deepEqual(frios.map((p) => p.price), [...frios.map((p) => p.price)].sort((a, b) => a - b));
});
