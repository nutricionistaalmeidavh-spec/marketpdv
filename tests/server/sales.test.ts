import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { getSale } from '../../server/commands/sales.ts';
import { cmd, freshDb, makeUser, openCash, PASS } from './helpers.ts';

function seed(db:ReturnType<typeof freshDb>) {const admin=makeUser(db,'seed','admin');for(const i of venda().items)executeCommand(db,admin,cmd('product.save',{id:i.productId,code:i.productId,eans:[],name:i.name,detail:'',category:'mercearia',price:i.unitPrice,cost:0,unit:'un',minStock:0,active:true}));}

// Venda da imagem de referência: R$ 54,96 com 5 itens.
const venda = (extra: Record<string, unknown> = {}) => ({
  customer: 'Consumidor final',
  items: [
    { productId: 'p01', name: 'Arroz Tipo 1 5 kg', unitPrice: 2499, qty: 1000 },
    { productId: 'p03', name: 'Óleo de Soja 900 ml', unitPrice: 799, qty: 1000 },
    { productId: 'p02', name: 'Feijão Carioca 1 kg', unitPrice: 899, qty: 2000 },
    { productId: 'p06', name: 'Leite Integral 1 L', unitPrice: 400, qty: 1000 },
  ],
  payments: [{ method: 'dinheiro', amount: 6000 }],
  ...extra,
});

test('venda é gravada com número sequencial, itens e troco', () => {
  const db = freshDb(); seed(db);
  const ana = makeUser(db, 'ana', 'cashier');
  openCash(db, ana);
  const r1 = executeCommand(db, ana, cmd('sale.finalize', venda())).result as any;
  const r2 = executeCommand(db, ana, cmd('sale.finalize', venda())).result as any;
  assert.equal(r1.number, 1);
  assert.equal(r2.number, 2);
  assert.equal(r1.total, 5496);
  assert.equal(r1.change, 504);
  const s = getSale(db, { number: 1 })!;
  assert.equal(s.items.length, 4);
  assert.equal(s.operator, 'ANA');
  assert.deepEqual(s.payments, [{ method: 'dinheiro', amount: 6000 }]);
});

test('reenvio da mesma venda não duplica', () => {
  const db = freshDb(); seed(db);
  const ana = makeUser(db, 'ana', 'cashier');
  openCash(db, ana);
  const c = cmd('sale.finalize', venda());
  executeCommand(db, ana, c);
  assert.equal(executeCommand(db, ana, c).replayed, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sales').get()!.n, 1);
});

test('venda é imutável no banco', () => {
  const db = freshDb(); seed(db);
  const ana = makeUser(db, 'ana', 'cashier');
  openCash(db, ana);
  executeCommand(db, ana, cmd('sale.finalize', venda()));
  assert.throws(() => db.exec('UPDATE sales SET total = 1'), /imutável/);
  assert.throws(() => db.exec('DELETE FROM sale_items'), /imutável/);
});

test('pagamento insuficiente, troco no cartão e desconto acima do subtotal são recusados', () => {
  const db = freshDb(); seed(db);
  const gil = makeUser(db, 'gil', 'manager');
  openCash(db, gil);
  assert.throws(() => executeCommand(db, gil, cmd('sale.finalize', venda({ payments: [{ method: 'pix', amount: 100 }] }))), /não cobre/);
  assert.throws(() => executeCommand(db, gil, cmd('sale.finalize', venda({ payments: [{ method: 'debito', amount: 6000 }] }))), /Troco/);
  assert.throws(() => executeCommand(db, gil, cmd('sale.finalize', venda({ discount: 9999 }))), /maior que o subtotal/);
  assert.throws(() => executeCommand(db, gil, cmd('sale.finalize', venda({ items: [] }))), /1 a 500/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sales').get()!.n, 0);
  // Falhas não consomem número.
  assert.equal((executeCommand(db, gil, cmd('sale.finalize', venda())).result as any).number, 1);
});

test('pagamento misto com troco do dinheiro', () => {
  const db = freshDb(); seed(db);
  const ana = makeUser(db, 'ana', 'cashier');
  openCash(db, ana);
  const r = executeCommand(db, ana, cmd('sale.finalize', venda({ payments: [{ method: 'pix', amount: 3000 }, { method: 'dinheiro', amount: 3000 }] }))).result as any;
  assert.equal(r.change, 504);
});

test('desconto do caixa exige aprovação de quem pode dar desconto', () => {
  const db = freshDb(); seed(db);
  const ana = makeUser(db, 'ana', 'cashier');
  openCash(db, ana);
  makeUser(db, 'gil', 'manager');
  assert.throws(() => executeCommand(db, ana, cmd('sale.finalize', venda({ discount: 496 }))), /aprovação/);
  const r = executeCommand(db, ana, cmd('sale.finalize', venda({ discount: 496, approval: { username: 'gil', password: PASS } }))).result as any;
  assert.equal(r.total, 5000);
  assert.equal(getSale(db, { id: r.id })!.approvedBy, 'GIL');
});

test('cancelamento é um registro novo, com motivo, e só uma vez', () => {
  const db = freshDb(); seed(db);
  const ana = makeUser(db, 'ana', 'cashier');
  openCash(db, ana);
  const gil = makeUser(db, 'gil', 'manager');
  openCash(db, gil, 6000);
  const r = executeCommand(db, ana, cmd('sale.finalize', venda())).result as any;
  assert.throws(() => executeCommand(db, ana, cmd('sale.cancel', { saleId: r.id, reason: 'cliente desistiu' })), /não permite/);
  executeCommand(db, gil, cmd('sale.cancel', { saleId: r.id, reason: 'cliente desistiu' }));
  assert.throws(() => executeCommand(db, gil, cmd('sale.cancel', { saleId: r.id, reason: 'de novo' })), /já cancelada/);
  assert.equal(getSale(db, { id: r.id })!.cancellation!.reason, 'cliente desistiu');
});
