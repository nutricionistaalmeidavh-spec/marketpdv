import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceStore } from '../../server/modules/rede/devices.ts';
import { createPairings, MAX_PIN_ATTEMPTS, pairingUrl } from '../../server/modules/rede/pairing.ts';
import { privateAddress, routeAllowed } from '../../server/modules/rede/network.ts';
import { memoryDb } from './helpers.ts';

test('rede: só endereços privados e loopback', () => {
  for (const ip of ['10.0.0.5', '192.168.1.20', '172.16.0.1', '172.31.255.1', '127.0.0.1', '::1', '::ffff:192.168.0.3'])
    assert.equal(privateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.64.0.1', '', 'abc', '::ffff:1.1.1.1'])
    assert.equal(privateAddress(ip), false, ip);
});

test('rede: administração só na própria máquina; dispositivo só com LAN ligada', () => {
  const local = { remoteAddress: '127.0.0.1', host: 'localhost:3210' };
  const lan = { remoteAddress: '192.168.0.30', host: '192.168.0.10:3211' };
  assert.equal(routeAllowed('admin', local, true), true);
  assert.equal(routeAllowed('admin', lan, true), false);
  // DNS rebinding: IP local mas Host externo
  assert.equal(routeAllowed('admin', { remoteAddress: '127.0.0.1', host: 'evil.example:3210' }, true), false);
  assert.equal(routeAllowed('dispositivo', lan, false), false);
  assert.equal(routeAllowed('dispositivo', lan, true), true);
  assert.equal(routeAllowed('dispositivo', { remoteAddress: '200.1.2.3', host: 'x' }, true), false);
});

test('dispositivo: token só aparece uma vez, banco guarda hash, revogação é imediata', () => {
  const db = memoryDb('0300_rede_dispositivos.sql');
  let now = 1000;
  const devices = createDeviceStore(db, () => now);
  const { device, token } = devices.create({ name: '  Celular   do estoque ', role: 'movel', createdBy: 'admin' });
  assert.equal(device.name, 'Celular do estoque');
  assert.match(token, /^[a-f0-9]{64}$/);
  const raw = db.prepare('SELECT token_hash FROM devices').get() as { token_hash: string };
  assert.notEqual(raw.token_hash, token);
  assert.equal(JSON.stringify(devices.list()).includes(token), false);
  now = 2000;
  assert.equal(devices.authenticate(token)?.id, device.id);
  assert.equal(devices.get(device.id)?.lastSeenAt, 2000);
  assert.equal(devices.authenticate('f'.repeat(64)), null);
  assert.equal(devices.authenticate('curto'), null);
  assert.equal(devices.can(devices.authenticate(token), 'inventario.contar'), true);
  assert.equal(devices.can(devices.authenticate(token), 'venda.registrar'), false);
  assert.equal(devices.revoke(device.id, 'gerente'), true);
  assert.equal(devices.revoke(device.id, 'gerente'), false);
  assert.equal(devices.authenticate(token), null);
  assert.equal(devices.get(device.id)?.revokedBy, 'gerente');
  assert.throws(() => devices.create({ name: '', role: 'movel', createdBy: 'a' }), /Nome/);
  assert.throws(() => devices.create({ name: 'x', role: 'garcom' as never, createdBy: 'a' }), /Perfil/);
});

test('pareamento: QR + PIN, uso único, expira e morre após PINs errados', () => {
  const db = memoryDb('0300_rede_dispositivos.sql');
  let now = 0;
  const devices = createDeviceStore(db, () => now);
  const pairings = createPairings(devices, { now: () => now, ttl: 1000 });

  const t = pairings.issue({ role: 'caixa', name: 'Caixa 2', createdBy: 'admin' });
  assert.match(t.code, /^[a-f0-9]{64}$/);
  assert.match(t.pin, /^\d{6}$/);
  assert.equal(pairingUrl('192.168.0.10', 3211, t.code), `https://192.168.0.10:3211/movel/#parear=${t.code}`);
  const wrong = t.pin === '000000' ? '111111' : '000000';
  assert.deepEqual(pairings.consume(t.code, wrong), { ok: false, reason: 'PIN incorreto' });
  const ok = pairings.consume(t.code, t.pin);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.role, 'caixa');
    assert.equal(devices.authenticate(ok.token)?.name, 'Caixa 2');
  }
  assert.equal(pairings.consume(t.code, t.pin).ok, false, 'uso único');

  const exp = pairings.issue({ role: 'movel', name: 'Tablet', createdBy: 'admin' });
  now = 1001;
  assert.equal(pairings.consume(exp.code, exp.pin).ok, false, 'expirado');

  const brute = pairings.issue({ role: 'movel', name: 'Tablet', createdBy: 'admin' });
  const bad = brute.pin === '999999' ? '999998' : '999999';
  for (let i = 0; i < MAX_PIN_ATTEMPTS - 1; i++) assert.equal(pairings.consume(brute.code, bad).ok, false);
  const last = pairings.consume(brute.code, bad);
  assert.equal(last.ok, false);
  assert.equal(pairings.consume(brute.code, brute.pin).ok, false, 'código morto depois de 5 erros');
  assert.equal(devices.list().length, 1);
});

test('pareamento: limita pendentes', () => {
  const db = memoryDb('0300_rede_dispositivos.sql');
  const p = createPairings(createDeviceStore(db), { limit: 2 });
  p.issue({ role: 'movel', name: 'a', createdBy: 'x' });
  p.issue({ role: 'movel', name: 'b', createdBy: 'x' });
  assert.throws(() => p.issue({ role: 'movel', name: 'c', createdBy: 'x' }), /pendentes/);
});
