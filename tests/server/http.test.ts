import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cmd, PASS, startServer } from './helpers.ts';

test('fluxo HTTP: primeiro acesso, login, comando idempotente e auditoria', async () => {
  const s = await startServer();
  try {
    const a = s.client();
    assert.deepEqual((await a.get('/api/auth/status')).body, { setup: true, user: null });
    assert.equal((await a.get('/api/me')).status, 401);
    const setup = await a.post('/api/auth/setup', { username: 'dono', name: 'Dono', password: PASS });
    assert.equal(setup.status, 200);
    assert.match(a.cookie, /^mpdv_session=[a-f0-9]{64}$/);
    assert.equal((await s.client().post('/api/auth/setup', { username: 'x', name: 'X', password: PASS })).status, 409);

    const c = cmd('user.create', { username: 'ana', name: 'Ana', password: PASS, role: 'cashier' });
    const r1 = await a.post('/api/command', c);
    const r2 = await a.post('/api/command', c);
    assert.equal(r1.status, 200);
    assert.equal(r2.body.replayed, true);
    assert.equal(r2.body.result.id, r1.body.result.id);

    const caixa = s.client();
    assert.equal((await caixa.post('/api/auth/login', { username: 'ana', password: 'errada-123456' })).status, 401);
    assert.equal((await caixa.post('/api/auth/login', { username: 'ana', password: PASS })).status, 200);
    assert.equal((await caixa.get('/api/audit')).status, 403);
    assert.equal((await caixa.post('/api/command', cmd('settings.set', { key: 'loja.nome', value: 'X' }))).status, 403);

    const audit = await a.get('/api/audit?q=auth');
    assert.ok(audit.body.rows.some((r: { action: string }) => r.action === 'auth.loginFailed'));
    assert.ok(audit.body.rows.some((r: { action: string }) => r.action === 'auth.setup'));

    assert.equal((await caixa.post('/api/auth/logout')).status, 200);
    assert.equal((await caixa.get('/api/me')).status, 401);
  } finally {
    await s.close();
  }
});

test('POST de outra origem, sem JSON ou com Host estranho é recusado', async () => {
  const s = await startServer();
  try {
    const c = s.client();
    assert.equal((await c.post('/api/auth/login', {}, { origin: 'http://evil.example' })).status, 403);
    const form = await fetch(`http://127.0.0.1:${s.port}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}',
    });
    assert.equal(form.status, 415);
    const { request } = await import('node:http');
    const status = await new Promise<number>((resolve) => {
      const req = request({ host: '127.0.0.1', port: s.port, path: '/api/health', headers: { host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      });
      req.end();
    });
    assert.equal(status, 403);
  } finally {
    await s.close();
  }
});

test('login com muitas tentativas é limitado', async () => {
  const s = await startServer();
  try {
    const c = s.client();
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await c.post('/api/auth/login', { username: 'x', password: 'y' })).status;
    assert.equal(last, 429);
  } finally {
    await s.close();
  }
});

test('commandId inválido devolve 400', async () => {
  const s = await startServer();
  try {
    const a = s.client();
    await a.post('/api/auth/setup', { username: 'dono', name: 'Dono', password: PASS });
    assert.equal((await a.post('/api/command', { commandId: 'x', action: 'user.create' })).status, 400);
    assert.equal((await a.post('/api/command', { commandId: randomUUID(), action: 'x.y' })).status, 400);
  } finally {
    await s.close();
  }
});
