import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { getOrder, listOrders, pickingOrders, reservedBySku } from '../../server/modules/servicos/repo.ts';
import { storeProfile } from '../../server/commands/servicos.ts';
import { loadSales } from '../../server/modules/relatorios/vendas.ts';
import { missingProducts, scanPart } from '../../src/features/servicos/separacao.ts';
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
const os = (extra = {}) => ({ id: 'os-1', kind: 'campo', customer: 'Padaria Aurora', technician: 'Rafael', description: 'Instalar 4 câmeras', items: [{ productId: 'camera', qty: 4000 }, { productId: 'instalacao', qty: 4000 }], ...extra });
const ok = { by: 'Sr. Paulo', how: 'whatsapp' };
const cobrar = (extra = {}) => ({
  customer: 'Padaria Aurora', orderId: 'os-1',
  items: [{ productId: 'camera', name: 'camera', unitPrice: 18990, qty: 4000 }, { productId: 'instalacao', name: 'instalacao', unitPrice: 12000, qty: 4000 }],
  payments: [{ method: 'dinheiro', amount: 123960 }], ...extra,
});
const id = 'os-1';
const levar = (qty: number) => ({ id, to: 'Rafael', items: [{ sku: 'camera', qty }] });
const reservado = (db: Db) => reservedBySku(db).get('camera') ?? 0;
const status = (db: Db) => getOrder(db, id)!.status;
const caixa = (db: Db) => Number(db.prepare("SELECT COALESCE(SUM(CASE kind WHEN 'estorno' THEN -amount ELSE amount END),0) n FROM cash_moves").get()!.n);

test('do orçamento à quitação: reserva ao autorizar, baixa na retirada e nunca duas vezes', () => {
  const { db, run } = loja();
  assert.deepEqual([run('order.save', os()).status, reservado(db)], ['orcamento', 0]);
  assert.equal(getOrder(db, id)!.total, 123960);
  assert.throws(() => run('order.deliver', levar(1000)), /não permite/, 'sem autorização nada sai');
  run('order.authorize', { id, ...ok });
  assert.deepEqual([status(db), balance(db, 'camera'), reservado(db)], ['autorizada', 10000, 4000]);
  assert.throws(() => run('order.complete', { id }), /Falta retirar do estoque: 4 de camera/);
  run('order.pick', { id, items: [{ sku: 'camera', qty: 4000 }] });
  assert.throws(() => run('order.pick', { id, items: [{ sku: 'camera', qty: 5000 }] }), /faltam 4/);
  run('order.deliver', levar(3000)); // entrega parcial
  assert.deepEqual([status(db), balance(db, 'camera'), reservado(db)], ['execucao', 7000, 1000]);
  assert.throws(() => run('order.deliver', levar(2000)), /faltam só 1/);
  run('order.deliver', levar(1000));
  assert.deepEqual([balance(db, 'camera'), reservado(db)], [6000, 0]);
  assert.throws(() => run('sale.finalize', cobrar()), /não está pronta para cobrar/);
  run('order.complete', { id });
  const venda = run('sale.finalize', cobrar());
  assert.deepEqual([venda.shortages, balance(db, 'camera')], [[], 6000], 'cobrar não baixa de novo');
  assert.deepEqual([status(db), getOrder(db, id)!.saleNumber], ['faturada', venda.number]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM stock_moves WHERE sku='instalacao'").get()!.n, 0);
  assert.throws(() => run('sale.finalize', cobrar()), /já foi cobrada/);
  assert.throws(() => run('order.save', os()), /encerrada/);
  assert.throws(() => run('order.cancel', { id, reason: 'teste' }), /encerrada/);
});

test('cancelar a venda reabre a cobrança e não devolve peça que está com o cliente', () => {
  const { db, run } = loja();
  run('order.save', os()); run('order.authorize', { id, ...ok }); run('order.deliver', levar(4000)); run('order.complete', { id });
  const v = run('sale.finalize', cobrar());
  run('sale.cancel', { saleId: v.id, reason: 'cliente desistiu' });
  assert.deepEqual([balance(db, 'camera'), status(db), getOrder(db, id)!.saleId], [6000, 'concluida', null]);
  const v2 = run('sale.finalize', cobrar());
  assert.equal(v2.number, v.number + 1);
  run('sale.return', { saleId: v2.id, reason: 'defeito', confirmed: true, lines: [{ itemId: '1', qty: 1000, restock: true }] });
  assert.equal(balance(db, 'camera'), 7000, 'devolução volta pela saída da OS');
});

test('sobra sai da OS, volta ao mesmo lote e diminui o total', () => {
  const { db, run } = loja();
  run('product.save', product('bateria', 5000, { tracksLots: true }));
  run('stock.receive', { sku: 'bateria', qty: 2000, unitCost: 3000, lot: { lot: 'A', expires: '2099-01-01' } });
  run('order.save', os({ items: [{ productId: 'camera', qty: 4000 }, { productId: 'bateria', qty: 2000 }] })); run('order.authorize', { id, ...ok });
  run('order.deliver', { id, to: 'Rafael', items: [{ sku: 'camera', qty: 4000 }, { sku: 'bateria', qty: 2000 }] });
  assert.throws(() => run('order.save', os({ items: [{ productId: 'camera', qty: 4000 }] })), /já saiu do estoque/);
  assert.throws(() => run('order.giveBack', { id, from: 'Rafael', items: [{ sku: 'camera', qty: 5000 }] }), /só 4 saiu/);
  run('order.giveBack', { id, from: 'Rafael', leftover: true, items: [{ sku: 'camera', qty: 1000 }, { sku: 'bateria', qty: 1000 }] });
  assert.deepEqual([balance(db, 'camera'), balance(db, 'bateria'), reservado(db), getOrder(db, id)!.total], [7000, 1000, 0, 3 * 18990 + 5000]);
  assert.equal(db.prepare("SELECT SUM(qty) q FROM stock_balance WHERE sku='bateria' AND lot_key<>''").get()!.q, 1000);
  run('order.giveBack', { id, from: 'Rafael', items: [{ sku: 'camera', qty: 1000 }] }); // vai sair de novo
  assert.equal(reservado(db), 1000);
  run('order.deliver', levar(1000)); run('order.complete', { id });
});

test('cancelar solta a reserva e deixa a devolução pendente para o estoquista', () => {
  const { db, run } = loja();
  run('order.save', os()); run('order.authorize', { id, ...ok }); run('order.deliver', levar(1000));
  assert.equal(run('order.cancel', { id, reason: 'cliente desistiu' }).outside, 1);
  assert.deepEqual([reservado(db), balance(db, 'camera'), pickingOrders(db).length], [0, 9000, 1]);
  run('order.giveBack', { id, from: 'Rafael', items: [{ sku: 'camera', qty: 1000 }] });
  assert.deepEqual([balance(db, 'camera'), pickingOrders(db).length], [10000, 0]);
});

test('regra de pagamento: entrada, exceção do gerente e valor que sobe', () => {
  const { db, run } = loja();
  run('store.orderRules', { payment: 'entrada', percent: 50 });
  run('order.save', os());
  assert.throws(() => run('order.authorize', { id, ...ok }), /Falta receber R\$.619,80/);
  const ana = makeUser(db, 'ana', 'cashier'), gerente = makeUser(db, 'bia', 'manager');
  const comoAna = (data: unknown) => executeCommand(db, ana, cmd('order.authorize', data)).result as any;
  assert.throws(() => comoAna({ id, ...ok, exception: true }), /gerente/);
  assert.equal(comoAna({ id, ...ok, exception: true, approval: { username: gerente.username, password: PASS } }).order.status, 'autorizada');
  assert.equal(db.prepare("SELECT approved_by a FROM audit_log WHERE action='order.authorize'").get()!.a, 'BIA', 'a exceção fica registrada');
  const maior = os({ items: [{ productId: 'camera', qty: 5000 }, { productId: 'instalacao', qty: 4000 }] });
  assert.throws(() => run('order.save', maior), /nova autorização/);
  assert.throws(() => run('order.save', { ...maior, authorization: ok }), /Falta receber/);
  run('order.pay', { id, method: 'pix', amount: 80000 });
  assert.equal(run('order.save', { ...maior, authorization: ok }).auth.total, 142950);
  // Preço combinado não muda com o catálogo.
  run('product.save', product('camera', 99900));
  assert.equal(run('order.save', maior).total, 142950);
});

test('sinal entra no caixa quando recebido e só o restante entra na cobrança', () => {
  const { db, run } = loja();
  run('order.save', os());
  run('order.pay', { id, method: 'dinheiro', amount: 50000 });
  assert.equal(caixa(db), 50000);
  assert.equal(loadSales(db, 0, Date.now() + 1000).length, 0, 'sinal não é receita');
  assert.throws(() => run('order.pay', { id, method: 'pix', amount: 99999 }), /Falta receber só/);
  assert.throws(() => run('order.cancel', { id, reason: 'desistiu' }), /Devolva o sinal/);
  run('order.authorize', { id, ...ok }); run('order.deliver', levar(4000)); run('order.complete', { id });
  assert.throws(() => run('sale.finalize', cobrar()), /sinal da OS mudou/);
  const v = run('sale.finalize', cobrar({ payments: [{ method: 'adiantamento', amount: 50000 }, { method: 'pix', amount: 73960 }] }));
  assert.equal(caixa(db), 123960);
  assert.deepEqual(loadSales(db, 0, Date.now() + 1000)[0].payments, [{ method: 'dinheiro', amount: 50000 }, { method: 'pix', amount: 73960 }]);
  run('sale.cancel', { saleId: v.id, reason: 'erro', externalConfirmed: true });
  assert.deepEqual([caixa(db), getOrder(db, id)!.paid], [50000, 50000]);
  run('order.refund', { id, method: 'dinheiro', amount: 50000 });
  assert.deepEqual([caixa(db), getOrder(db, id)!.paid], [0, 0]);
});

test('OS toda paga antes fecha sem novo pagamento', () => {
  const { db, run } = loja();
  run('store.orderRules', { payment: 'total', percent: 50 });
  run('order.save', os()); run('order.pay', { id, method: 'dinheiro', amount: 123960 });
  run('order.authorize', { id, ...ok }); run('order.deliver', levar(4000)); run('order.complete', { id });
  run('sale.finalize', cobrar({ payments: [{ method: 'adiantamento', amount: 123960 }] }));
  assert.deepEqual([caixa(db), status(db)], [123960, 'faturada']);
});

test('balcão só vende peça reservada com liberação', () => {
  const { db, run } = loja();
  run('order.save', os()); run('order.authorize', { id, ...ok });
  const ana = makeUser(db, 'ana', 'cashier'); openCash(db, ana);
  const vender = (n: number, extra = {}) => executeCommand(db, ana, cmd('sale.finalize', { items: [{ productId: 'camera', name: 'camera', unitPrice: 18990, qty: n * 1000 }], payments: [{ method: 'dinheiro', amount: 18990 * n }], ...extra })).result as any;
  assert.deepEqual(vender(6).reserveSold, []);
  assert.throws(() => vender(1), /Reservado para ordem de serviço: camera/);
  assert.deepEqual(vender(1, { approval: { username: 'dono', password: PASS } }).reserveSold, ['camera']);
});

test('estoquista separa sem ver preço nem mexer no resto', async () => {
  const s = await startServer();
  try {
    const dono = s.client();
    await dono.post('/api/auth/setup', { username: 'dono', name: 'Dono', password: PASS });
    const como = async (c: typeof dono, action: string, data: unknown) => c.post('/api/command', cmd(action, data));
    await como(dono, 'product.save', product('camera', 18990)); await como(dono, 'stock.receive', { sku: 'camera', qty: 1000, unitCost: 1 });
    const u = await como(dono, 'user.create', { username: 'leo', name: 'Léo', password: PASS, role: 'cashier' });
    await como(dono, 'user.permissions', { id: u.body.result.id, permissions: ['picking'] });
    await como(dono, 'order.save', os({ phone: '16999', items: [{ productId: 'camera', qty: 4000 }] })); await como(dono, 'order.authorize', { id, ...ok });
    const leo = s.client(); await leo.post('/api/auth/login', { username: 'leo', password: PASS });
    const r = (await leo.get('/api/picking')).body;
    assert.doesNotMatch(JSON.stringify(r), /price|cost|18990|16999|total/);
    assert.deepEqual([r.products[0].shelf, r.products[0].reserved], [1000, 4000]);
    assert.equal(missingProducts(r)[0].missing, 3000);
    assert.equal(scanPart(r.orders[0], r.products, 'CAMERA')?.sku, 'camera');
    assert.equal((await como(leo, 'order.deliver', levar(1000))).status, 200);
    for (const p of ['/api/orders', '/api/stock', '/api/financeiro', '/api/products']) assert.equal((await leo.get(p)).status, 403, p);
    assert.equal((await como(leo, 'stock.adjust', { sku: 'camera', counted: 0, reason: 'x' })).status, 403);
    assert.equal((await dono.get('/api/stock')).body.items[0].reserved, 3000);
  } finally { await s.close(); }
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
  assert.throws(() => run('order.save', os({ kind: 'bancada' })), /aparelho/);
  assert.throws(() => run('order.save', os({ items: [{ productId: 'nada', qty: 1000 }] })), /inexistente/);
  assert.throws(() => run('order.save', os({ items: [{ productId: 'camera', qty: 1500 }] })), /fracionária/);
  run('order.save', os({ items: [] }));
  assert.throws(() => run('order.authorize', { id, ...ok }), /Inclua/);
  assert.throws(() => run('order.authorize', { id, how: 'loja' }), /quem autorizou/);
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
    assert.deepEqual((await c.get('/api/orders')).body, { orders: [], rules: { payment: 'livre', percent: 50, street: false }, field: { linked: false, technicians: [], types: [] } });
  } finally { await s.close(); }
});
