import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createDeviceStore } from '../../server/modules/rede/devices.ts';
import { createRealtime } from '../../server/modules/rede/realtime.ts';
import { memoryDb } from './helpers.ts';

function listen(): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((_q, r) => r.end());
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}

function open(port: number, path: string, origin = `http://127.0.0.1:${port}`) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { origin });
  const msgs: any[] = [];
  const closed = new Promise<{ code: number; reason: string }>((res) => ws.on('close', (code, reason) => res({ code, reason: reason.toString() })));
  const errored = new Promise<Error>((res) => ws.on('error', res));
  ws.on('message', (d) => { const msg=JSON.parse(d.toString()); if(msg.type!=='heartbeat') msgs.push(msg); });
  const opened = new Promise<void>((res) => ws.on('open', () => res()));
  const next = async (n: number) => {
    for (let i = 0; i < 100 && msgs.length < n; i++) await new Promise((r) => setTimeout(r, 10));
    return msgs[n - 1];
  };
  return { ws, msgs, closed, errored, opened, next };
}

test('tempo real: caixa local entra direto, dispositivo autentica, revogação derruba', async () => {
  const { server, port } = await listen();
  const devices = createDeviceStore(memoryDb('0300_rede_dispositivos.sql'));
  const rt = createRealtime(server, { lan: () => false, secure: false, verifyDevice: devices.authenticate.bind(devices), authorizeLocal: () => true, heartbeatMs: 50 });
  try {
    const caixa = open(port, '/ws/caixa');
    assert.deepEqual(await caixa.next(1), { type: 'ready', revision: 0 });

    const { device, token } = devices.create({ name: 'Celular', role: 'movel', createdBy: 'admin' });
    const movel = open(port, '/ws/movel');
    await movel.opened;
    movel.ws.send(JSON.stringify({ type: 'auth', token }));
    assert.equal((await movel.next(1)).type, 'ready');

    assert.equal(rt.changed('estoque', 'precos'), 1);
    assert.deepEqual(await caixa.next(2), { type: 'changed', revision: 1, topics: ['estoque', 'precos'] });
    assert.deepEqual(await movel.next(2), { type: 'changed', revision: 1, topics: ['estoque', 'precos'] });

    devices.revoke(device.id, 'admin');
    const c = await movel.closed;
    assert.equal(c.code, 1008);
    assert.match(c.reason, /revoked/);
    caixa.ws.close();
  } finally {
    rt.close();
    server.close();
  }
});

test('tempo real: recusa token errado, perfil trocado, origem estranha e rota desconhecida', async () => {
  const { server, port } = await listen();
  const devices = createDeviceStore(memoryDb('0300_rede_dispositivos.sql'));
  const rt = createRealtime(server, { lan: () => false, secure: false, verifyDevice: devices.authenticate.bind(devices) });
  try {
    const bad = open(port, '/ws/movel');
    await bad.opened;
    bad.ws.send(JSON.stringify({ type: 'auth', token: 'a'.repeat(64) }));
    assert.equal((await bad.closed).code, 1008);

    const { token } = devices.create({ name: 'Celular', role: 'movel', createdBy: 'admin' });
    const wrongRole = open(port, '/ws/caixa');
    await wrongRole.opened;
    wrongRole.ws.send(JSON.stringify({ type: 'auth', token }));
    assert.equal((await wrongRole.closed).code, 1008, 'celular não vira caixa');

    const foreign = open(port, '/ws/caixa', 'http://evil.example');
    assert.match((await foreign.errored).message, /403/);

    const unknown = open(port, '/ws/admin');
    assert.match((await unknown.errored).message, /403/);
  } finally {
    rt.close();
    server.close();
  }
});
