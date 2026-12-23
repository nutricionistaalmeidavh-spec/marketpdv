import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { bridgeStatus, cleanUrl, cloudLink, connect, createBridge, disconnect, push } from '../../server/modules/nuvem/ponte.ts';
import { previousMonths } from '../../server/modules/nuvem/retrato.ts';
import { cmd, freshDb, makeUser, openCash, PASS, startServer } from './helpers.ts';

/** Faz o papel do app do dono. */
async function nuvem() {
  const copia = new Map<string, { versao: number; dados: any }>(), n = { envios: 0, modo: 200, perder: false, token: 'pdv_' + 'a'.repeat(64) };
  const s: Server = createServer((q, r) => {
    let t = ''; q.on('data', (d) => (t += d)); q.on('end', () => {
      const b = JSON.parse(t || '{}'), fim = (st: number, c: unknown) => r.writeHead(st, { 'content-type': 'application/json' }).end(JSON.stringify(c));
      if (q.url === '/api/pdv/ativar') return b.codigo === 'ABCD-EFGH' ? fim(201, { token: n.token }) : fim(403, { erro: 'Código incorreto ou vencido. Gere outro no app.' });
      if (q.headers.authorization !== 'Bearer ' + n.token) return fim(401, { erro: 'x' });
      if (n.modo !== 200) return fim(n.modo, {});
      if (q.url === '/api/pdv/enviar') { n.envios++; for (const i of b.itens) if (i.versao > (copia.get(i.chave)?.versao ?? 0)) copia.set(i.chave, i); if (n.perder) { n.perder = false; return q.socket.destroy(); } }
      fim(200, { ok: true });
    });
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return { n, copia, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, fechar: () => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }) };
}
function loja() {
  const db = freshDb(), u = makeUser(db, 'dono', 'admin'), run = (a: string, d: unknown) => executeCommand(db, u, cmd(a, d)).result as any;
  run('product.save', { id: 'cam', code: 'cam', eans: [], name: 'Câmera', detail: '', category: 'c', price: 10000, cost: 0, unit: 'un', minStock: 5000, active: true });
  run('stock.receive', { sku: 'cam', qty: 10000, unitCost: 6000 }); openCash(db, u, 5000);
  const vender = (n: number) => run('sale.finalize', { items: [{ productId: 'cam', name: 'x', unitPrice: 10000, qty: n * 1000 }], payments: [{ method: 'dinheiro', amount: 10000 * n }] });
  return { db, run, vender };
}
const mes = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).slice(0, 7);

test('liga com código, envia o retrato e só reenvia o que mudou', async () => {
  const c = await nuvem(), { db, run, vender } = loja();
  try {
    await assert.rejects(connect(db, { url: c.url, code: 'errado-1', store: 'Loja' }), /incorreto ou vencido/);
    assert.equal(cloudLink(db), null);
    await connect(db, { url: c.url, code: 'ABCD-EFGH', store: 'Loja' });
    vender(2);
    run('order.save', { id: 'os1', kind: 'campo', customer: 'Ana', description: 'x', items: [{ productId: 'cam', qty: 4000 }] }); run('order.authorize', { id: 'os1', by: 'Ana', how: 'loja' });
    run('finance.accountCreate', { kind: 'pagar', category: 'operacional', name: 'Aluguel', party: 'Imobiliária', amount: 150000, due: '2020-01-10', competence: '2020-01-10' });
    assert.ok(await push(db, 2) > 0);
    const d = (k: string) => c.copia.get(k)?.dados, v = d('vendas:' + mes());
    assert.deepEqual([v.total, v.custo, v.quantidade, v.dias.length], [20000, 12000, 1, 1]);
    assert.equal(d('caixa').abertos[0].dinheiro, 25000);
    assert.deepEqual([d('contas').pagar.total, d('contas').pagar.vencidas], [150000, 150000]);
    assert.deepEqual([d('estoque:0').itens[0].prateleira, d('estoque:0').itens[0].reservado, d('estoque_baixo').itens[0].disponivel], [8000, 4000, 4000]);
    assert.equal(d('os').lista[0].situacao, 'Autorizada');
    assert.equal(d('resultado:' + mes()).linhas.find((l: any) => l.id === 'resultado').valor, 8000);
    assert.equal(await push(db, 2), 0, 'nada mudou');
    vender(1); const antes = c.copia.get('contas')!.versao;
    assert.ok(await push(db, 2) > 0);
    assert.equal(d('vendas:' + mes()).total, 30000); assert.equal(c.copia.get('contas')!.versao, antes, 'contas não mudaram e não foram de novo');
  } finally { await c.fechar(); }
});

test('sem internet a loja segue; resposta perdida não duplica nem falta', async () => {
  const c = await nuvem(), { db, vender } = loja();
  try {
    await connect(db, { url: c.url, code: 'ABCD-EFGH', store: 'Loja' });
    c.n.modo = 503; await assert.rejects(push(db, 1)); for (let i = 0; i < 3; i++) vender(1);
    c.n.modo = 200; c.n.perder = true; await assert.rejects(push(db, 1), /Sem conexão/);
    await push(db, 1);
    const v = c.copia.get('vendas:' + mes())!.dados;
    assert.deepEqual([v.total, v.quantidade], [30000, 3]);
  } finally { await c.fechar(); }
});

test('a fila espera entre tentativas e para quando a chave é recusada', async () => {
  const c = await nuvem(), { db, vender } = loja(); let t = Date.now();
  const b = createBridge({ db: () => db, now: () => t, every: 1e9 });
  try {
    await connect(db, { url: c.url, code: 'ABCD-EFGH', store: 'Loja' }); await new Promise((r) => setTimeout(r, 300));
    const inicio = c.n.envios; assert.ok(inicio > 0, 'envia assim que liga');
    vender(1); await new Promise((r) => setImmediate(r)); await b.tick(); assert.equal(c.n.envios, inicio, 'junta mudanças próximas');
    t += 41_000; await b.tick(); assert.ok(c.n.envios > inicio, 'menos de 1 minuto depois da venda já foi');
    c.n.token = 'outro'; vender(1); await new Promise((r) => setImmediate(r)); t += 41_000; await b.tick();
    assert.match(bridgeStatus(db).error, /não reconhece mais/);
    await disconnect(db); assert.equal(bridgeStatus(db).linked, false);
  } finally { b.stop(); await c.fechar(); }
});

test('só o administrador liga, e a chave não volta para a tela', async () => {
  const c = await nuvem(), s = await startServer();
  try {
    const dono = s.client(); await dono.post('/api/auth/setup', { username: 'dono', name: 'Dono', password: PASS });
    await dono.post('/api/command', cmd('user.create', { username: 'ana', name: 'Ana', password: PASS, role: 'manager' }));
    const ana = s.client(); await ana.post('/api/auth/login', { username: 'ana', password: PASS });
    assert.equal((await ana.post('/api/nuvem/ligar', { url: c.url, code: 'ABCD-EFGH' })).status, 403);
    const r = await dono.post('/api/nuvem/ligar', { url: c.url, code: 'ABCD-EFGH' });
    assert.equal(r.status, 200); assert.doesNotMatch(JSON.stringify(r.body) + JSON.stringify((await dono.get('/api/nuvem')).body) + JSON.stringify((await dono.get('/api/audit')).body), /pdv_/);
    assert.equal((await dono.post('/api/command', cmd('settings.set', { key: 'cloud.link', value: { url: 'https://x' } }))).status, 400);
  } finally { await s.close(); await c.fechar(); }
});

test('endereço: https por padrão, sem senha embutida e sem http fora do teste local', () => {
  assert.equal(cleanUrl(' loja.exemplo.workers.dev/dados '), 'https://loja.exemplo.workers.dev');
  assert.throws(() => cleanUrl('http://loja.exemplo.com'), /https/);
  assert.throws(() => cleanUrl('https://a:b@loja.com'), /inválido/);
  assert.deepEqual(previousMonths('2027-02', 3), ['2027-02', '2027-01', '2026-12']);
});
