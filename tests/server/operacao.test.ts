import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { applyRefundEffects, applySaleEffects } from '../../server/commands/operacao.ts';
import { loadCashBook, loadStock } from '../../server/modules/p1/repo.ts';
import { balance } from '../../src/features/stock/ledger.ts';
import { shiftSummary } from '../../src/features/cash/shift.ts';
import { cmd, freshDb, makeUser, startServer, PASS } from './helpers.ts';

const product = { id: 'arroz', code: '1001', eans: ['7891000315507'], name: 'Arroz 5 kg', detail: '5 kg', category: 'mercearia', price: 2790, cost: 2100, unit: 'un', minStock: 5000, active: true, tracksLots: true };

test('turno: abre, sangria, venda com estoque FEFO, estorno e fechamento', () => {
  const db = freshDb();
  const admin = makeUser(db, 'admin', 'admin');
  const caixa = makeUser(db, 'caixa', 'cashier');
  const run = (u: typeof admin, action: string, data: unknown) => executeCommand(db, u, cmd(action, data), { now: Date.parse('2026-12-11T15:00:00Z') }).result as any;

  run(admin, 'product.save', product);
  assert.throws(() => run(caixa, 'product.save', product), /não permite/);
  run(admin, 'stock.receive', { sku: 'arroz', qty: 10000, unitCost: 2000, lot: { lot: 'L1', expires: '2027-01-01' } });

  const shift = run(caixa, 'cash.open', { opening: 10000 });
  assert.equal(shift.opening, 10000);
  assert.throws(() => run(caixa, 'cash.open', { opening: 0 }), /Já existe caixa aberto/);
  run(caixa, 'cash.move', { kind: 'sangria', amount: 4000, reason: 'Cofre' });

  // simula o sale.finalize do P0 chamando os efeitos P1 na transação
  const r = applySaleEffects({ db, user: caixa, now: Date.now() }, { saleId: 'v1', payments: [{ method: 'dinheiro', amount: 2790 }, { method: 'pix', amount: 2790 }], items: [{ productId: 'arroz', qty: 2000 }] });
  assert.deepEqual(r.shortages, []);
  assert.equal(balance(loadStock(db, ['arroz']), 'arroz'), 8000);
  applyRefundEffects({ db, user: caixa, now: Date.now() }, { id: 'd1', saleId: 'v1', method: 'dinheiro', amount: 2790, reason: 'Devolução', restock: [{ sku: 'arroz', qty: 1000 }] });
  assert.equal(balance(loadStock(db, ['arroz']), 'arroz'), 9000);
  const book = loadCashBook(db, caixa.id);
  assert.equal(shiftSummary(book, book.shifts[0]).expectedCash, 10000 - 4000 + 2790 - 2790);

  const closed = run(caixa, 'cash.close', { counted: 6000, denominations: [{ value: 5000, qty: 1 }, { value: 1000, qty: 1 }] });
  assert.equal(closed.difference, 0);
  assert.throws(() => db.prepare('UPDATE cash_shifts SET counted = 1').run(), /imutável/);
  assert.throws(() => db.prepare('DELETE FROM cash_moves').run(), /imutável/);
});

test('compra recebida gera estoque, lote e contas a pagar; fiado respeita limite e aprovação', () => {
  const db = freshDb();
  const admin = makeUser(db, 'admin', 'admin');
  const gerente = makeUser(db, 'gerente', 'manager');
  const caixa = makeUser(db, 'caixa', 'cashier');
  const run = (u: typeof admin, action: string, data: unknown) => executeCommand(db, u, cmd(action, data)).result as any;
  run(admin, 'product.save', product);
  run(gerente, 'supplier.save', { id: 'f1', name: 'Distribuidora', document: '', phone: '', email: '', active: true });
  run(gerente, 'purchase.save', { id: 'c1', supplierId: 'f1', lines: [{ sku: 'arroz', name: 'Arroz', qty: 20000, cost: 2000 }], firstDue: '2027-01-10' });
  run(gerente, 'purchase.send', { id: 'c1' });
  const p = run(gerente, 'purchase.receive', { id: 'c1', lines: [{ sku: 'arroz', qty: 5000, lot: { lot: 'X', expires: '2027-02-01' } }] });
  assert.equal(p.status, 'parcial');
  assert.equal(balance(loadStock(db, ['arroz']), 'arroz'), 5000);
  assert.equal((db.prepare('SELECT SUM(amount) s FROM payables').get() as any).s, 10000);
  assert.equal(db.prepare("SELECT SUM(amount) s FROM fin_accounts WHERE category='mercadoria'").get()?.s,10000);

  // caixa cadastra cliente sem limite; liberar limite exige aprovação de quem tem "finance"
  run(caixa, 'customer.save', { id: 'c1', name: 'Maria', cpf: '', phone: '', addresses: [], creditLimit: 0, active: true });
  assert.throws(() => run(caixa, 'customer.save', { id: 'c1', name: 'Maria', cpf: '', phone: '', addresses: [], creditLimit: 5000, active: true }), /aprovação/);
  executeCommand(db, caixa, cmd('customer.save', { id: 'c1', name: 'Maria', cpf: '', phone: '', addresses: [], creditLimit: 5000, active: true, approval: { username: 'gerente', password: PASS } }));
  run(caixa, 'cash.open', { opening: 0 });
  applySaleEffects({ db, user: caixa, now: Date.now() }, { saleId: 'v9', payments: [{ method: 'fiado', amount: 3000 }], items: [], fiado: { customerId: 'c1', due: '2027-01-05' } });
  assert.throws(() => applySaleEffects({ db, user: caixa, now: Date.now() }, { saleId: 'v10', payments: [{ method: 'fiado', amount: 2001 }], items: [], fiado: { customerId: 'c1', due: '2027-01-05' } }), /Limite/);
  const s = run(caixa, 'receivable.settle', { customerId: 'c1', amount: 1000, method: 'pix' });
  assert.deepEqual(s.applied, [{ id: 'fiado:v9', amount: 1000 }]);
  assert.equal(db.prepare("SELECT SUM(fs.amount) n FROM fin_settlements fs JOIN fin_accounts f ON f.id=fs.account_id WHERE f.request_id='fiado:v9'").get()?.n,1000);
});

test('rotas de leitura: turno, estoque com alertas e importação CSV com prévia', async () => {
  const srv = await startServer();
  try {
    makeUser(srv.db, 'admin', 'admin');
    const c = srv.client();
    await c.post('/api/auth/login', { username: 'admin', password: PASS });
    assert.deepEqual((await c.get('/api/cash/current')).body, { shift: null });
    const csv = 'codigo;nome;categoria;preco;estoque_minimo\n2001;Feijão;mercearia;8,49;10\n2002;Erro;mercearia;x;\n';
    const prev = await c.post('/api/command', cmd('product.import', { csv }));
    assert.equal(prev.status, 200);
    assert.equal(prev.body.result.applied, 0);
    assert.match(prev.body.result.preview[1].error, /Preço/);
    const bad = await c.post('/api/command', cmd('product.import', { csv, confirm: true }));
    assert.equal(bad.status, 400);
    const ok = await c.post('/api/command', cmd('product.import', { csv: csv.split('\n').slice(0, 2).join('\n'), confirm: true }));
    assert.equal(ok.body.result.applied, 1);
    const st = await c.get('/api/stock');
    assert.equal(st.body.alerts[0].kind, 'abaixo_minimo');
  } finally {
    await srv.close();
  }
});

test('sale.finalize exige caixa aberto, lança o dinheiro líquido do troco e baixa estoque', () => {
  const db = freshDb();
  const admin = makeUser(db, 'admin', 'admin');
  const caixa = makeUser(db, 'caixa', 'cashier');
  executeCommand(db, admin, cmd('product.save', product));
  executeCommand(db, admin, cmd('stock.receive', { sku: 'arroz', qty: 3000, unitCost: 2000 }));
  const venda = {
    customer: 'Consumidor final',
    items: [{ productId: 'arroz', ean: '7891000315507', name: 'Arroz 5 kg', unitPrice: 2790, qty: 2000 }],
    payments: [{ method: 'dinheiro', amount: 5000 }, { method: 'debito', amount: 1000 }],
  };
  assert.throws(() => executeCommand(db, caixa, cmd('sale.finalize', venda)), /Abra o caixa/);
  executeCommand(db, caixa, cmd('cash.open', { opening: 2000 }));
  const r = executeCommand(db, caixa, cmd('sale.finalize', venda)).result as any;
  assert.equal(r.change, 420);
  const book = loadCashBook(db, caixa.id);
  const s = shiftSummary(book, book.shifts[0]);
  assert.equal(s.byMethod.dinheiro, 4580);
  assert.equal(s.byMethod.debito, 1000);
  assert.equal(s.expectedCash, 6580);
  assert.equal(balance(loadStock(db, ['arroz']), 'arroz'), 1000);
  // vende mais do que tem: passa, mas avisa
  const r2 = executeCommand(db, caixa, cmd('sale.finalize', { ...venda, payments: [{ method: 'pix', amount: 5580 }] })).result as any;
  assert.deepEqual(r2.shortages, [{ sku: 'arroz', qty: 1000 }]);
  assert.throws(() => executeCommand(db, caixa, cmd('sale.finalize', { ...venda, payments: [{ method: 'fiado', amount: 5580 }] })), /Fiado exige cliente/);
});
