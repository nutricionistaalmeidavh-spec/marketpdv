import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { getOrder, listOrders } from '../../server/modules/servicos/repo.ts';
import { storeProfile } from '../../server/commands/servicos.ts';
import { cmd, freshDb, makeUser, openCash, startServer, PASS } from './helpers.ts';

type Db = ReturnType<typeof freshDb>;
const product = (id: string, price: number, extra = {}) => ({ id, code: id, eans: [], name: id, detail: '', category: 'cameras', price, cost: 100, unit: 'un', minStock: 0, active: true, ...extra });
const balance = (db: Db, sku: string) => Number(db.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock_balance WHERE sku=?').get(sku)!.q);

function loja() {
  const db = freshDb();
  const admin = makeUser(db, 'dono', 'admin');
  const run = (action: string, data: unknown) => executeCommand(db, admin, cmd(action, data)).result as any;
  run('product.save', product('camera', 18990));
  run('product.save', product('instalacao', 12000, { service: true, minStock: 5000 }));
  run('stock.receive', { sku: 'camera', qty: 10000, unitCost: 9000 });
  openCash(db, admin);
  return { db, admin, run };
}
const os = (extra = {}) => ({ id: 'os-1', customer: 'Padaria Aurora', phone: '', technician: 'Rafael', description: 'Instalar 4 câmeras', items: [{ productId: 'camera', qty: 4000 }, { productId: 'instalacao', qty: 4000 }], done: true, ...extra });
const cobrar = (extra = {}) => ({
  customer: 'Padaria Aurora', orderId: 'os-1',
  items: [{ productId: 'camera', name: 'camera', unitPrice: 18990, qty: 4000 }, { productId: 'instalacao', name: 'instalacao', unitPrice: 12000, qty: 4000 }],
  payments: [{ method: 'dinheiro', amount: 123960 }], ...extra,
});

test('OS vai de aberta a cobrada, baixa só as peças e não cobra duas vezes', () => {
  const { db, run } = loja();
  assert.equal(run('order.save', os({ done: false })).status, 'aberta');
  assert.throws(() => run('sale.finalize', cobrar()), /não está pronta para cobrar/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sales').get()!.n, 0, 'a venda recusada não fica gravada');
  assert.equal(balance(db, 'camera'), 10000);
  assert.deepEqual([run('order.save', os()).status, getOrder(db, 'os-1')!.number], ['concluida', 1]);
  const venda = run('sale.finalize', cobrar());
  assert.deepEqual(venda.shortages, [], 'serviço não pode aparecer como falta de estoque');
  assert.equal(balance(db, 'camera'), 6000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM stock_moves WHERE sku='instalacao'").get()!.n, 0);
  assert.deepEqual([getOrder(db, 'os-1')!.status, getOrder(db, 'os-1')!.saleNumber], ['faturada', venda.number]);
  assert.throws(() => run('sale.finalize', cobrar()), /já foi cobrada/);
  assert.throws(() => run('order.save', os()), /encerrada/);
  assert.throws(() => run('order.cancel', { id: 'os-1', reason: 'teste' }), /encerrada/);
});

test('cancelar a venda devolve o estoque e a OS volta para cobrança', () => {
  const { db, run } = loja();
  run('order.save', os());
  const v = run('sale.finalize', cobrar());
  run('sale.cancel', { saleId: v.id, reason: 'cliente desistiu' });
  assert.equal(balance(db, 'camera'), 10000);
  assert.deepEqual([getOrder(db, 'os-1')!.status, getOrder(db, 'os-1')!.saleId], ['concluida', null]);
  assert.equal(run('sale.finalize', cobrar()).number, v.number + 1);
});

test('devolver um serviço devolve o dinheiro sem mexer no estoque', () => {
  const { db, run } = loja();
  const v = run('sale.finalize', cobrar({ orderId: undefined }));
  const r = run('sale.return', { saleId: v.id, reason: 'serviço refeito', confirmed: true, lines: [{ itemId: '2', qty: 1000, restock: true }] });
  assert.equal(r.amount, 12000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM stock_moves WHERE sku='instalacao'").get()!.n, 0);
});

test('serviço não aceita estoque, compra, lote nem produto com saldo', () => {
  const { run } = loja();
  assert.throws(() => run('stock.receive', { sku: 'instalacao', qty: 1000, unitCost: 0 }), /não tem estoque/);
  assert.throws(() => run('purchase.save', { id: 'c1', supplierId: 'x', lines: [{ sku: 'instalacao', qty: 1000, cost: 1 }] }), /pedido de compra/);
  assert.throws(() => run('product.save', product('x', 1, { service: true, tracksLots: true })), /sem lote/);
  assert.throws(() => run('product.save', product('camera', 18990, { service: true })), /Zere o estoque/);
  assert.equal(run('product.import', { csv: 'codigo;nome;categoria;preco\ninstalacao;Instalação;servicos;150,00', confirm: true }).preview[0].product.service, true, 'CSV preserva a marcação');
});

test('OS recusa dados incompletos, item inativo e perfil sem permissão', () => {
  const { db, run } = loja();
  assert.throws(() => run('order.save', os({ customer: ' ' })), /cliente/);
  assert.throws(() => run('order.save', os({ items: [] })), /Inclua/);
  assert.throws(() => run('order.save', os({ items: [{ productId: 'nada', qty: 1000 }] })), /inexistente/);
  assert.throws(() => run('order.save', os({ items: [{ productId: 'camera', qty: 1500 }] })), /fracionária/);
  run('order.save', os());
  const caixa = makeUser(db, 'ana', 'cashier');
  assert.throws(() => executeCommand(db, caixa, cmd('order.cancel', { id: 'os-1', reason: 'não veio' })), /não permite/);
  assert.throws(() => executeCommand(db, caixa, cmd('store.configure', { edition: 'servicos', name: 'x' })), /não permite/);
  run('order.cancel', { id: 'os-1', reason: 'cliente desistiu' });
  assert.equal(listOrders(db)[0].status, 'cancelada');
});

test('instalação existente continua como mercado até o administrador trocar', async () => {
  const s = await startServer();
  try {
    const c = s.client();
    assert.equal((await c.get('/api/orders')).status, 401);
    await c.post('/api/auth/setup', { username: 'dono', name: 'Dono', password: PASS });
    assert.deepEqual((await c.get('/api/store')).body, { edition: 'mercado', name: 'MarketPDV' });
    assert.equal((await c.post('/api/command', cmd('store.configure', { edition: 'outra', name: 'Loja' }))).status, 400);
    assert.equal((await c.post('/api/command', cmd('settings.set', { key: 'store.profile', value: 1 }))).status, 400);
    assert.equal((await c.post('/api/command', cmd('store.configure', { edition: 'servicos', name: 'Loja Teste' }))).status, 200);
    assert.deepEqual(storeProfile(s.db), { edition: 'servicos', name: 'Loja Teste' });
    assert.deepEqual((await c.get('/api/orders')).body, { orders: [] });
  } finally { await s.close(); }
});
