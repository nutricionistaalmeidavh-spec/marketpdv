import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommand } from '../../server/commands.ts';
import { estornarComissao, lancarComissaoVenda } from '../../server/commands/diferenciais.ts';
import { registerPorts, resetPorts } from '../../server/modules/ports.ts';
import { cmd, freshDb, makeUser, startServer } from '../server/helpers.ts';

test('vendedor, comissão na venda e estorno na devolução, com relatório pelo período', async () => {
  const srv = await startServer();
  const { db } = srv;
  const admin = makeUser(db, 'admin', 'admin');
  const caixa = makeUser(db, 'caixa', 'cashier');
  try {
    assert.throws(() => executeCommand(db, caixa, cmd('seller.save', { name: 'Ana', rateBps: 250 })), /perfil/);
    const ana = executeCommand(db, admin, cmd('seller.save', { name: 'Ana', rateBps: 250, porCategoria: { bebidas: 100 } })).result as { id: string };
    const now = Date.parse('2026-12-10T15:00:00-03:00');
    const l = lancarComissaoVenda(db, { saleId: 's1', sellerId: ana.id, itens: [{ category: 'mercearia', netCents: 10_000 }, { category: 'bebidas', netCents: 5000 }], now })!;
    assert.equal(l.amountCents, 300);
    lancarComissaoVenda(db, { saleId: 's1', sellerId: ana.id, itens: [{ category: 'mercearia', netCents: 10_000 }], now });
    assert.equal((db.prepare('SELECT COUNT(*) n FROM commission_entries').get() as { n: number }).n, 1, 'venda não lança duas vezes');
    estornarComissao(db, { saleId: 's1', devolucaoId: 'd1', devolvidoCents: 7500, now });
    estornarComissao(db, { saleId: 's1', devolucaoId: 'd1', devolvidoCents: 7500, now });

    const c = srv.client();
    await c.post('/api/auth/login', { username: 'admin', password: 'senha-forte-123' });
    const r = await c.get('/api/comissoes?de=2026-12-10&ate=2026-12-10');
    assert.equal(r.status, 200);
    assert.deepEqual([r.body[0].comissaoCents, r.body[0].estornosCents, r.body[0].aPagarCents], [300, 150, 150]);
    assert.deepEqual((await c.get('/api/comissoes?de=2026-12-11&ate=2026-12-11')).body, []);
  } finally {
    await srv.close();
  }
});

test('rotas que dependem de P1/P2 respondem 503 claro até serem ligadas', async () => {
  const srv = await startServer();
  makeUser(srv.db, 'admin', 'admin');
  try {
    const c = srv.client();
    await c.post('/api/auth/login', { username: 'admin', password: 'senha-forte-123' });
    const r = await c.get('/api/compras/sugestao');
    assert.equal(r.status, 503);
    assert.match(r.body.error, /purchaseInputs/);
    registerPorts({ purchaseInputs: () => [{ productId: 'p1', name: 'Leite', vendasDiarias: Array(28).fill(10_000), estoqueMilli: 0 }] });
    const ok = await c.get('/api/compras/sugestao?cobertura=7');
    assert.equal(ok.body[0].urgencia, 'ruptura');
  } finally {
    resetPorts();
    await srv.close();
  }
});

test('configurações: segredos do PSP e da IA não voltam para a tela nem para a auditoria', async () => {
  const db = freshDb();
  const admin = makeUser(db, 'admin', 'admin');
  const pix = { type: 'email', key: 'loja@exemplo.com', name: 'Mercado', city: 'Campinas' };
  const r = executeCommand(db, admin, cmd('pagamentos.configurar', {
    pix,
    pixDinamico: { baseUrl: 'https://psp.example', clientId: 'id', clientSecret: 'SEGREDO-PSP', cert: 'CERT', key: 'CHAVE-PRIVADA' },
    tef: { provider: 'simulador' },
  })).result;
  assert.equal(JSON.stringify(r).includes('SEGREDO'), false);
  assert.throws(() => executeCommand(db, admin, cmd('pagamentos.configurar', { pix: null, pixDinamico: { baseUrl: 'https://x' } })), /chave Pix/);
  assert.throws(() => executeCommand(db, admin, cmd('ia.configurar', { enabled: true })), /chave de API/);
  const ia = executeCommand(db, admin, cmd('ia.configurar', { enabled: true, apiKey: 'sk-ant-' + 'x'.repeat(40) })).result;
  assert.deepEqual(ia, { enabled: true, hasKey: true, model: 'claude-opus-5-5' });
  const audit = JSON.stringify(db.prepare('SELECT * FROM audit_log').all());
  assert.equal(audit.includes('SEGREDO'), false);
  assert.equal(audit.includes('CHAVE-PRIVADA'), false);
  assert.equal(audit.includes('sk-ant-'), false);
});

test('fechar inventário zerando não contados exige aprovação de gerente', () => {
  const db = freshDb();
  const gerente = makeUser(db, 'gerente', 'manager');
  makeUser(db, 'outro', 'manager');
  registerPorts({ products: () => [], stock: () => null, applyAdjustments: () => {} });
  try {
    const s = executeCommand(db, gerente, cmd('inventario.abrir', { kind: 'inventario' })).result as { id: string };
    assert.throws(() => executeCommand(db, gerente, cmd('inventario.fechar', { sessionId: s.id, zerarNaoContados: true })), /aprovação/);
    const ok = executeCommand(db, gerente, cmd('inventario.fechar', { sessionId: s.id, zerarNaoContados: true, approval: { username: 'outro', password: 'senha-forte-123' } }));
    assert.ok(ok.result);
    assert.throws(() => executeCommand(db, gerente, cmd('inventario.contar', { sessionId: s.id, productId: 'p', qtyMilli: 1, mode: 'somar' })), /encerrada/);
  } finally {
    resetPorts();
  }
});
