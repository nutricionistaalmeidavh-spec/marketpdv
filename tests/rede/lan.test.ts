import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:https';
import { WebSocket } from 'ws';
import { executeCommand } from '../../server/commands.ts';
import { createLanServer, listenLan } from '../../server/lan.ts';
import { generateLocalCertificate } from '../../server/modules/rede/certificate.ts';
import { registerPorts, resetPorts } from '../../server/modules/ports.ts';
import { emitChange } from '../../server/modules/rede/events.ts';
import { cmd, freshDb, makeUser, PASS } from '../server/helpers.ts';

const tls = generateLocalCertificate(['127.0.0.1']);

function call(port: number, method: string, path: string, opts: { body?: unknown; token?: string; cookie?: string; origin?: string } = {}) {
  return new Promise<{ status: number; body: any; cookie: string | null }>((resolve, reject) => {
    const data = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        ca: tls.ca,
        servername: 'localhost',
        headers: {
          host: `127.0.0.1:${port}`,
          ...(data ? { 'content-type': 'application/json', origin: opts.origin ?? `https://127.0.0.1:${port}` } : {}),
          ...(opts.token ? { 'x-device-token': opts.token } : {}),
          ...(opts.cookie ? { cookie: opts.cookie } : {}),
        },
      },
      (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => resolve({ status: res.statusCode!, body: b ? JSON.parse(b) : null, cookie: (res.headers['set-cookie']?.[0] ?? '').split(';')[0] || null }));
      },
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('LAN: pareia por QR+PIN, consulta preço, celular faz inventário e recebe aviso em tempo real', async () => {
  const db = freshDb();
  const admin = makeUser(db, 'admin', 'admin');
  const estoquista = makeUser(db, 'estoque', 'manager');
  const caixa = makeUser(db, 'caixa', 'cashier');
  const stock = new Map([['p1', 4000]]);
  const applied: unknown[] = [];
  registerPorts({
    products: () => [{ id: 'p1', name: 'Arroz 5 kg', eans: ['7898505180014'], price: 2790, unit: 'un' }],
    stock: (_db, id) => (stock.has(id) ? { qtyMilli: stock.get(id)!, minMilli: 5000 } : null),
    applyAdjustments: (_db, adj) => applied.push(...adj),
  });
  const lan = createLanServer({ db, tls });
  const port = await listenLan(lan.server, 0);
  try {
    // Pareamento: administrador gera no caixa principal; celular manda código + PIN.
    const ticket = executeCommand(db, admin, cmd('device.pair', { role: 'movel', name: 'Celular estoque' })).result as { code: string; pin: string };
    const replay = await call(port, 'POST', '/lan/api/parear', { body: { code: ticket.code, pin: '00000x' } });
    assert.equal(replay.status, 400);
    const paired = await call(port, 'POST', '/lan/api/parear', { body: { code: ticket.code, pin: ticket.pin } });
    assert.equal(paired.status, 200);
    const token = paired.body.token as string;

    assert.equal((await call(port, 'GET', '/lan/api/eu')).status, 401, 'sem token do dispositivo');
    const eu = await call(port, 'GET', '/lan/api/eu', { token });
    assert.deepEqual([eu.body.device.role, eu.body.user], ['movel', null]);

    const consulta = await call(port, 'GET', '/lan/api/consulta?codigo=7898505180014', { token });
    assert.deepEqual([consulta.body.name, consulta.body.low], ['Arroz 5 kg', true]);

    // Escrever exige login de usuário; caixa não tem permissão de estoque.
    const semLogin = await call(port, 'POST', '/lan/api/command', { token, body: cmd('inventario.abrir', { kind: 'inventario' }) });
    assert.equal(semLogin.status, 401);
    const loginCaixa = await call(port, 'POST', '/lan/api/login', { token, body: { username: 'caixa', password: PASS } });
    const negado = await call(port, 'POST', '/lan/api/command', { token, cookie: loginCaixa.cookie!, body: cmd('inventario.abrir', { kind: 'inventario' }) });
    assert.equal(negado.status, 403);
    void caixa;

    const login = await call(port, 'POST', '/lan/api/login', { token, body: { username: 'estoque', password: PASS } });
    assert.match(login.cookie!, /^mpdv_lan=/);
    const cookie = login.cookie!;
    const origemErrada = await call(port, 'POST', '/lan/api/command', { token, cookie, origin: 'https://evil.example', body: cmd('inventario.abrir', { kind: 'inventario' }) });
    assert.equal(origemErrada.status, 403);
    const configurarPelaRede = await call(port, 'POST', '/lan/api/command', { token, cookie, body: cmd('lan.configure', { enabled: false, port: 4318 }) });
    assert.equal(configurarPelaRede.status, 403, 'configuração só no computador do caixa');

    const wsOpts = { ca: tls.ca, servername: 'localhost', origin: `https://127.0.0.1:${port}`, headers: { host: `127.0.0.1:${port}` } };
    const ws = new WebSocket(`wss://127.0.0.1:${port}/ws/movel`, wsOpts as unknown as ConstructorParameters<typeof WebSocket>[1]);
    const msgs: any[] = [];
    ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
    await new Promise((r) => ws.on('open', r));
    ws.send(JSON.stringify({ type: 'auth', token }));

    const abrir = await call(port, 'POST', '/lan/api/command', { token, cookie, body: cmd('inventario.abrir', { kind: 'inventario' }) });
    assert.equal(abrir.status, 200, JSON.stringify(abrir.body));
    const sessionId = abrir.body.result.id as string;
    for (let i = 0; i < 3; i++)
      assert.equal((await call(port, 'POST', '/lan/api/command', { token, cookie, body: cmd('inventario.contar', { sessionId, productId: 'p1', qtyMilli: 1000, mode: 'somar' }) })).status, 200);
    const fechar = await call(port, 'POST', '/lan/api/command', { token, cookie, body: cmd('inventario.fechar', { sessionId }) });
    assert.equal(fechar.status, 200, JSON.stringify(fechar.body));
    assert.deepEqual(applied, [{ type: 'ajuste', productId: 'p1', qtyMilli: -1000, reason: 'inventario', reference: sessionId }]);
    const row = db.prepare('SELECT device_id FROM inventory_counts LIMIT 1').get() as { device_id: string };
    assert.equal(row.device_id, eu.body.device.id, 'contagem registra o aparelho');

    for (let i = 0; i < 100 && !msgs.some((m) => m.type === 'changed'); i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(msgs.find((m) => m.type === 'changed'), { type: 'changed', revision: 1, topics: ['estoque'] });

    // Revogar derruba consulta e WebSocket.
    executeCommand(db, admin, cmd('device.revoke', { id: eu.body.device.id }));
    emitChange('dispositivos');
    assert.equal((await call(port, 'GET', '/lan/api/eu', { token })).status, 401);
    const closed = await new Promise<number>((r) => ws.on('close', (c) => r(c)));
    assert.equal(closed, 1008);
    void estoquista;
  } finally {
    lan.close();
    resetPorts();
  }
});

test('LAN: rota de pareamento limita tentativas por IP', async () => {
  const db = freshDb();
  const lan = createLanServer({ db, tls });
  const port = await listenLan(lan.server, 0);
  try {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await call(port, 'POST', '/lan/api/parear', { body: { code: 'x', pin: '123456' } })).status;
    assert.equal(last, 429);
  } finally {
    lan.close();
  }
});
