import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { loadFinance } from '../../server/modules/financeiro/repo.ts';
import { loadSales } from '../../server/modules/relatorios/vendas.ts';
import { cmd, freshDb, makeUser, openCash, PASS, startServer } from './helpers.ts';

const OFX = readFileSync(new URL('../fixtures/extrato.ofx', import.meta.url), 'utf8');
const venda = (payments: unknown[] = [{ method: 'dinheiro', amount: 6000 }]) => ({
  customer: 'Consumidor final',
  items: [
    { productId: 'p03', name: 'Arroz Branco Tipo 1 5 kg', unitPrice: 2790, qty: 1000 },
    { productId: 'p01', name: 'Refrigerante Cola 2 L', unitPrice: 899, qty: 2000 },
  ],
  payments,
});

function seed(db:ReturnType<typeof freshDb>) {const admin=makeUser(db,'seed','admin');for(const i of venda().items)executeCommand(db,admin,cmd('product.save',{id:i.productId,code:i.productId,eans:[],name:i.name,detail:'',category:'Mercearia',price:i.unitPrice,cost:100,unit:'un',minStock:0,active:true}));}
test('comandos do financeiro gravam no SQLite e respeitam regras e idempotência', () => {
  const db = freshDb();
  const gil = makeUser(db, 'gil', 'manager');
  const ana = makeUser(db, 'ana', 'cashier');
  const create = cmd('finance.accountCreate', { kind: 'pagar', category: 'mercadoria', name: 'NF 10', amount: 90000, due: '2026-12-10', installments: 3, splitTotal: true });
  assert.throws(() => executeCommand(db, ana, create), /perfil não permite/);
  const r = executeCommand(db, gil, create).result as { ids: string[] };
  assert.equal(r.ids.length, 3);
  assert.equal(executeCommand(db, gil, create).replayed, true);
  assert.equal(loadFinance(db).accounts.length, 3);

  executeCommand(db, gil, cmd('finance.settle', { id: r.ids[0], amount: 10000, method: 'pix' }));
  assert.throws(() => executeCommand(db, gil, cmd('finance.settle', { id: r.ids[0], amount: 20001, method: 'pix' })), /acima do saldo/);
  assert.throws(() => executeCommand(db, gil, cmd('finance.cancel', { id: r.ids[0], reason: 'x' })), /baixa/);
  executeCommand(db, gil, cmd('finance.cancel', { id: r.ids[2], reason: 'Duplicada' }));
  assert.throws(() => db.exec('DELETE FROM fin_settlements'), /imutável/);

  const s = loadFinance(db);
  assert.deepEqual(s.accounts.map((a) => [a.installment?.index, a.amount, a.due, a.cancelled]), [
    [1, 30000, '2026-12-10', false], [2, 30000, '2027-01-10', false], [3, 30000, '2027-02-10', true],
  ]);
  assert.equal(s.accounts[0].settlements[0].amount, 10000);

  executeCommand(db, gil, cmd('finance.ruleSave', { id: 'aluguel', name: 'Aluguel', kind: 'pagar', category: 'operacional', party: '', amount: 450000, start: '2026-12-05', competence: '2026-12-05', costCenter: '' }));
  const g = executeCommand(db, gil, cmd('finance.recurrenceGenerate', { until: '2027-01-31' })).result as { generated: number };
  assert.ok(g.generated >= 1);
  assert.equal((executeCommand(db, gil, cmd('finance.recurrenceGenerate', { until: '2027-01-31' })).result as { generated: number }).generated, 0);
});

test('OFX importado no banco, reimportação não duplica e conciliação dá baixa', () => {
  const db = freshDb();
  const gil = makeUser(db, 'gil', 'manager');
  executeCommand(db, gil, cmd('finance.bankSave', { id: 'b1', name: 'Conta corrente', opening: 100000 }));
  const fiado = (executeCommand(db, gil, cmd('finance.accountCreate', { kind: 'receber', category: 'fiado', name: 'Fiado', party: 'Maria', amount: 48790, due: '2026-12-05' })).result as { id: string }).id;
  assert.deepEqual(executeCommand(db, gil, cmd('finance.ofxImport', { bankId: 'b1', raw: OFX })).result, { id: 'b1', imported: 3, skipped: 0 });
  assert.deepEqual(executeCommand(db, gil, cmd('finance.ofxImport', { bankId: 'b1', raw: OFX })).result, { id: 'b1', imported: 0, skipped: 3 });
  const pix = loadFinance(db).bankEntries.find((e) => e.fitid === 'A002')!;
  executeCommand(db, gil, cmd('finance.reconcile', { entryId: pix.id, accountId: fiado }));
  const s = loadFinance(db);
  assert.equal(s.bankEntries.find((e) => e.id === pix.id)!.status, 'conciliado');
  assert.equal(s.accounts[0].settlements[0].bankEntryId, pix.id);
  const tarifa = s.bankEntries.find((e) => e.fitid === 'A003')!;
  executeCommand(db, gil, cmd('finance.ignoreEntry', { entryId: tarifa.id, note: 'Tarifa' }));
  assert.equal(loadFinance(db).bankEntries.find((e) => e.id === tarifa.id)!.status, 'ignorado');
});

test('vendas do caixa viram registros de relatório (troco fora do dinheiro, cancelada marcada)', () => {
  const db = freshDb();
  const ana = makeUser(db, 'ana', 'cashier');
  const gil = makeUser(db, 'gil', 'manager');
  seed(db);
  openCash(db, ana);
  openCash(db,gil,6000);
  executeCommand(db, ana, cmd('sale.finalize', venda()));
  const r2 = executeCommand(db, ana, cmd('sale.finalize', venda([{ method: 'pix', amount: 2000 }, { method: 'dinheiro', amount: 3000 }]))).result as { id: string };
  executeCommand(db, gil, cmd('sale.cancel', { saleId: r2.id, reason: 'teste',externalConfirmed:true }));
  const sales = loadSales(db, 0, Date.now() + 1000);
  assert.equal(sales.length, 2);
  assert.deepEqual(sales[0].payments, [{ method: 'dinheiro', amount: 4588 }]);
  assert.equal(sales[0].lines[0].category, 'Mercearia');
  assert.equal(sales[0].lines[0].cost, 100);
  assert.equal(sales[1].status, 'cancelada');
  assert.deepEqual(sales[1].payments, [{ method: 'pix', amount: 2000 }, { method: 'dinheiro', amount: 2588 }]);
});

test('rotas: leitura com permissão, exportação XLSX/PDF e licença em modo livre', async () => {
  const srv = await startServer();
  try {
    makeUser(srv.db, 'gil', 'manager');
    makeUser(srv.db, 'ana', 'cashier');
    const bia = makeUser(srv.db, 'bia', 'cashier');
    seed(srv.db);
    openCash(srv.db, bia);
    executeCommand(srv.db, bia, cmd('sale.finalize', venda()));
    const anon = srv.client();
    assert.equal((await anon.get('/api/licenca')).body.mode, 'livre');
    assert.equal((await anon.get('/api/financeiro')).status, 401);

    const ana = srv.client();
    await ana.post('/api/auth/login', { username: 'ana', password: PASS });
    assert.equal((await ana.get('/api/relatorios/dre?de=2026-01-01&ate=2026-12-31')).status, 403);

    const gil = srv.client();
    await gil.post('/api/auth/login', { username: 'gil', password: PASS });
    const r = await gil.post('/api/command', { commandId: randomUUID(), action: 'finance.accountCreate', data: { kind: 'pagar', category: 'operacional', name: 'Energia', amount: 12800, due: '2026-12-12' } });
    assert.equal(r.status, 200);
    assert.equal((await gil.get('/api/financeiro')).body.accounts.length, 1);
    const today = new Date().toISOString().slice(0, 10);
    const reg = await gil.get(`/api/relatorios/registros?de=${today.slice(0, 8)}01&ate=${today}`);
    assert.equal(reg.body.sales.length, 1);
    assert.equal((await gil.get('/api/relatorios/vendas?de=2026-12-31&ate=2026-12-01')).status, 400);

    const base = `http://127.0.0.1:${srv.port}`;
    const xlsx = await fetch(`${base}/api/relatorios/exportar?formato=xlsx&de=2026-01-01&ate=2027-12-31&secoes=resumo,dre,produtos`, { headers: { cookie: gil.cookie } });
    assert.equal(xlsx.status, 200);
    assert.match(xlsx.headers.get('content-type')!, /spreadsheetml/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await xlsx.arrayBuffer());
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['Resumo do período', 'DRE gerencial', 'Produtos e curva ABC']);
    const pdf = await fetch(`${base}/api/relatorios/exportar?formato=pdf&de=2026-01-01&ate=2027-12-31`, { headers: { cookie: gil.cookie } });
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    const bad = await fetch(`${base}/api/relatorios/exportar?formato=docx&de=2026-01-01&ate=2026-12-31`, { headers: { cookie: gil.cookie } });
    assert.equal(bad.status, 400);
  } finally {
    await srv.close();
  }
});
