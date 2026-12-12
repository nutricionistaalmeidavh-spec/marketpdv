import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyStock, balance, lotBalances } from '../../src/features/stock/ledger.ts';
import { emptyPurchases, receivePurchase, returnToSupplier, savePurchase, saveSupplier, sendPurchase, supplierBalance, cancelPurchase } from '../../src/features/purchases/purchases.ts';
import { activePromotions, promotionDiscounts, validatePromotion, type PromoRule } from '../../src/features/promotions/promotions.ts';

test('compra com recebimento parcial, lote, conta a pagar e devolução', () => {
  let b = saveSupplier(emptyPurchases(), { id: 'f1', name: 'Distribuidora Boa Safra', document: '11.222.333/0001-81', phone: '', email: '', active: true });
  assert.throws(() => saveSupplier(b, { id: 'f2', name: 'X', document: '123', phone: '', email: '', active: true }), /inválido/);
  b = savePurchase(b, { id: 'c1', supplierId: 'f1', reference: 'PED-10', lines: [{ sku: 'arroz', name: 'Arroz', qty: 20000, cost: 2000 }, { sku: 'feijao', name: 'Feijão', qty: 10000, cost: 650 }], installments: 2, firstDue: '2027-01-10' }, 1);
  b = sendPurchase(b, 'c1');
  let stock = emptyStock();
  ({ book: b, stock } = receivePurchase(b, stock, { id: 'r1', at: 0, amount: 0, lines: [{ sku: 'arroz', qty: 10000, lot: { lot: 'L1', expires: '2027-06-01' } }] }, 'c1', 2));
  assert.equal(b.purchases[0].status, 'parcial');
  assert.equal(balance(stock, 'arroz'), 10000);
  assert.equal(lotBalances(stock, 'arroz')[0].lot, 'L1');
  assert.deepEqual(b.payables.map((p) => [p.amount, p.due]), [[10000, '2027-01-10'], [10000, '2027-02-10']]);
  // reenvio do mesmo recebimento não duplica
  const again = receivePurchase(b, stock, { id: 'r1', at: 0, amount: 0, lines: [{ sku: 'arroz', qty: 10000 }] }, 'c1', 3);
  assert.equal(again.book, b);
  assert.throws(() => receivePurchase(b, stock, { id: 'r2', at: 0, amount: 0, lines: [{ sku: 'arroz', qty: 10001 }] }, 'c1', 3), /acima do pedido/);
  assert.throws(() => cancelPurchase(b, 'c1', 'x'), /devolução/);
  ({ book: b, stock } = receivePurchase(b, stock, { id: 'r2', at: 0, amount: 0, lines: [{ sku: 'arroz', qty: 10000 }, { sku: 'feijao', qty: 10000 }] }, 'c1', 4));
  assert.equal(b.purchases[0].status, 'recebido');
  ({ book: b, stock } = returnToSupplier(b, stock, { id: 'd1', purchaseId: 'c1', lines: [{ sku: 'feijao', qty: 2000 }], reason: 'Embalagem furada' }, '2026-12-11', 5));
  assert.equal(balance(stock, 'feijao'), 8000);
  assert.equal(supplierBalance(b, 'f1'), 20000 + 20000 + 6500 - 1300);
});

const products = [{ id: 'refri', unit: 'un' as const, active: true }, { id: 'salg', unit: 'un' as const, active: true }, { id: 'queijo', unit: 'kg' as const, active: true }];

test('promoção por quantidade, kit e peso, sem uso duplo do item', () => {
  const rules: PromoRule[] = [
    { id: 'leve3', name: '3 refris por 15', active: true, kind: 'quantidade', price: 1500, items: [{ sku: 'refri', qty: 3 }] },
    { id: 'combo', name: 'Refri + salgado', active: true, kind: 'kit', price: 900, items: [{ sku: 'refri', qty: 1 }, { sku: 'salg', qty: 1 }] },
    { id: 'queijo1kg', name: 'Queijo acima de 1 kg', active: true, kind: 'peso', price: 3990, items: [{ sku: 'queijo', qty: 1000 }] },
  ].map((r) => validatePromotion(r as PromoRule, products));
  // 4 refris (6,00) + 1 salgado (5,00): melhor = 3 por 15 + combo 9 = 24 (cheio 29)
  const r = promotionDiscounts(
    [{ sku: 'refri', unit: 'un', qty: 4, price: 600 }, { sku: 'salg', unit: 'un', qty: 1, price: 500 }, { sku: 'queijo', unit: 'kg', qty: 1200, price: 4990 }],
    rules,
  );
  assert.equal(r.discounts[0] + r.discounts[1], 500);
  assert.equal(r.discounts[2], 5988 - 4788);
  assert.deepEqual(r.applied.map((a) => a.id).sort(), ['combo', 'leve3', 'queijo1kg']);
  assert.throws(() => validatePromotion({ id: 'x', name: 'x', active: true, kind: 'peso', price: 1, items: [{ sku: 'refri', qty: 1 }] }, products), /kg/);
});

test('promoção com dia e horário (happy hour virando a meia-noite)', () => {
  const rule: PromoRule = { id: 'noite', name: 'Noite', active: true, kind: 'quantidade', price: 1000, items: [{ sku: 'refri', qty: 2 }], schedule: { days: [5], start: '22:00', end: '02:00' } };
  // sexta 23:00 em São Paulo = sábado 02:00 UTC
  assert.equal(activePromotions([rule], Date.parse('2026-12-12T02:00:00Z')).length, 1);
  // sábado 01:30 local (ainda dentro, começou na sexta)
  assert.equal(activePromotions([rule], Date.parse('2026-12-12T04:30:00Z')).length, 1);
  // sábado 03:00 local: fora
  assert.equal(activePromotions([rule], Date.parse('2026-12-12T06:00:00Z')).length, 0);
  assert.equal(activePromotions([{ ...rule, schedule: undefined, until: '2026-12-01' }], Date.parse('2026-12-12T02:00:00Z')).length, 0);
});
