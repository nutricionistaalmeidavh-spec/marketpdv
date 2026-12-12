import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exchangeBalance, returnPreview, validateCancel, type SoldSale } from '../../src/features/sales/returns.ts';
import { toggleFavorite, undoLast } from '../../src/features/sales/quick.ts';
import { addReceivable, openBalance, overdue, settle, validateCustomer, whatsappLink, type Customer } from '../../src/features/customers/customers.ts';

const sale: SoldSale = {
  id: 'v1', status: 'paga', discount: 300, total: 2700, returns: [],
  items: [
    { id: 'i1', sku: 'refri', name: 'Refri', unit: 'un', qty: 3000, total: 1800 },
    { id: 'i2', sku: 'queijo', name: 'Queijo', unit: 'kg', qty: 500, total: 1200 },
  ],
};

test('devolução proporcional com desconto rateado e saldo devolvível', () => {
  const p = returnPreview(sale, [{ itemId: 'i1', qty: 1000, restock: true }]);
  assert.equal(p.amount, 540); // 1800 - 180 de desconto = 1620 / 3
  const after: SoldSale = { ...sale, returns: [{ id: 'd1', lines: [{ itemId: 'i1', qty: 1000 }], amount: 540 }] };
  assert.equal(returnPreview(after, [{ itemId: 'i1', qty: 2000 }]).amount, 1080);
  assert.throws(() => returnPreview(after, [{ itemId: 'i1', qty: 3000 }]), /saldo devolvível/);
  assert.throws(() => returnPreview(sale, [{ itemId: 'i1', qty: 500 }]), /inteira/);
  assert.equal(returnPreview(sale, [{ itemId: 'i2', qty: 250 }]).amount, 540);
  assert.throws(() => validateCancel(' '), /motivo/);
  assert.deepEqual(exchangeBalance(540, 700), { toPay: 160, toRefund: 0 });
});

test('caixa rápido: favoritos e desfazer último item', () => {
  assert.deepEqual(toggleFavorite(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleFavorite(['a', 'b'], 'a'), ['b']);
  const r = undoLast([{ productId: 'a', qty: 3 }, { productId: 'b', qty: 1 }], [{ sku: 'a', qty: 2 }, { sku: 'b', qty: 1 }]);
  assert.deepEqual(r.lines, [{ productId: 'a', qty: 3 }]);
  assert.deepEqual(undoLast(r.lines, r.history).lines, [{ productId: 'a', qty: 1 }]);
});

test('cliente com limite de fiado, quitação do mais antigo e WhatsApp', () => {
  const c: Customer = validateCustomer({ id: 'c1', name: ' Maria ', cpf: '529.982.247-25', phone: '(31) 99999-0000', addresses: [], creditLimit: 10000, active: true }, []);
  assert.equal(c.cpf, '52998224725');
  assert.throws(() => validateCustomer({ ...c, id: 'c2' }, [c]), /já cadastrado/);
  let rs = addReceivable([], c, { id: 'f1', saleId: 'v1', amount: 6000, due: '2026-12-01' }, 1);
  rs = addReceivable(rs, c, { id: 'f2', saleId: 'v2', amount: 3000, due: '2027-01-01' }, 2);
  assert.throws(() => addReceivable(rs, c, { id: 'f3', saleId: 'v3', amount: 1001, due: '2027-01-01' }, 3), /Limite/);
  assert.equal(overdue(rs, '2026-12-11').length, 1);
  const s = settle(rs, 'c1', 7000);
  assert.deepEqual(s.applied, [{ id: 'f1', amount: 6000 }, { id: 'f2', amount: 1000 }]);
  assert.equal(openBalance(s.receivables, 'c1'), 2000);
  assert.match(whatsappLink('31 99999-0000', 'Cupom 154'), /^https:\/\/wa\.me\/5531999990000\?text=Cupom%20154$/);
});
