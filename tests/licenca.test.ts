import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLicense, PRODUCT } from '../server/modules/licenca/licenca.ts';
import { buildEvent } from '../server/modules/telemetria/telemetria.ts';

const DAY = 86_400_000;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const key = publicKey.export({ format: 'jwk' });

function entitlement(installationId: string, email = 'loja@exemplo.com', extra = {}) {
  const payload = { product: PRODUCT, kind: 'COMMERCIAL', installationId, licenseId: 'L1', email, issuedAt: new Date(0).toISOString(), expiresAt: null, ...extra };
  const signature = sign('sha256', Buffer.from(JSON.stringify(payload)), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return { payload, signature };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('sem exigência (desenvolvimento) tudo é liberado', () => {
  assert.deepEqual(createLicense({ dir: '.', required: false }).status(), { mode: 'livre', usable: true });
});

test('avaliação conta dias e expira; relógio voltando não estende', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lic-'));
  let t = Date.parse('2026-12-01T12:00:00Z');
  const lic = createLicense({ dir, key, required: true, trialDays: 15, now: () => t, send: async () => json({}) });
  assert.equal(lic.status().mode, 'avaliacao');
  assert.equal(lic.status().daysLeft, 15);
  t += 10 * DAY;
  assert.equal(lic.status().daysLeft, 5);
  t -= 5 * DAY;
  const s = lic.status();
  assert.equal(s.clockWarning, true);
  assert.equal(s.usable, false);
  t += 20 * DAY;
  assert.deepEqual([lic.status().mode, lic.status().usable], ['expirada', false]);
});

test('ativação valida a assinatura, persiste e sobrevive a reinício', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lic-'));
  const t = Date.parse('2026-12-01T12:00:00Z');
  let sent: { url: string; body: Record<string, string> } | null = null;
  const send = (async (url: string, init: RequestInit) => {
    sent = { url, body: JSON.parse(String(init.body)) };
    return json({ entitlement: entitlement(sent.body.installationId) });
  }) as typeof fetch;
  const lic = createLicense({ dir, key, required: true, now: () => t, send });
  await assert.rejects(lic.activate({ email: 'x', code: '12' }), /seis dígitos/);
  const st = await lic.activate({ email: ' Loja@Exemplo.com ', code: '123456' });
  assert.equal(st.mode, 'ativa');
  assert.equal(sent!.body.product, 'MARKETPDV');
  assert.equal(sent!.body.email, 'loja@exemplo.com');
  const again = createLicense({ dir, key, required: true, now: () => t + 400 * DAY, send });
  assert.deepEqual([again.status().mode, again.status().email], ['ativa', 'loja@exemplo.com']);
});

test('assinatura adulterada, outra instalação ou chave errada não liberam', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lic-'));
  const t = Date.parse('2026-12-01T12:00:00Z');
  const lic = createLicense({ dir, key, required: true, now: () => t, send: (async () => json({ entitlement: entitlement('00000000-0000-0000-0000-000000000000') })) as typeof fetch });
  await assert.rejects(lic.activate({ email: 'loja@exemplo.com', code: '123456' }), /incompatível/);
  const id = JSON.parse(readFileSync(join(dir, 'licenca-instalacao.json'), 'utf8')).id;
  const forged = entitlement(id);
  forged.payload.licenseId = 'L2';
  writeFileSync(join(dir, 'licenca.json'), JSON.stringify(forged));
  assert.equal(createLicense({ dir, key, required: true, now: () => t }).status().mode, 'avaliacao');
  writeFileSync(join(dir, 'licenca.json'), '{corrompido');
  assert.equal(createLicense({ dir, key, required: true, now: () => t }).status().mode, 'avaliacao');
});

test('revalidação: falha de rede mantém, revogação explícita bloqueia', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lic-'));
  const t = Date.parse('2026-12-01T12:00:00Z');
  let mode: 'ok' | 'offline' | 'revoked' = 'ok';
  const send = (async (url: string, init?: RequestInit) => {
    if (mode === 'offline') throw new TypeError('fetch failed');
    if (url.includes('/activation/')) return json({ entitlement: entitlement(JSON.parse(String(init!.body)).installationId) });
    return json(mode === 'revoked' ? { product: PRODUCT, active: false, expiresAt: null } : { product: PRODUCT, active: true });
  }) as typeof fetch;
  const lic = createLicense({ dir, key, required: true, now: () => t, send });
  await lic.activate({ email: 'loja@exemplo.com', code: '123456' });
  mode = 'offline';
  await lic.revalidate();
  assert.equal(lic.status().mode, 'ativa');
  mode = 'revoked';
  await lic.revalidate();
  assert.deepEqual([lic.status().mode, lic.status().usable], ['revogada', false]);
  assert.equal(createLicense({ dir, key, required: true, now: () => t, send }).status().mode, 'revogada');
});

test('telemetria é opt-in e só leva campos técnicos', () => {
  const base = { installationId: 'i', version: '0.2.0', os: 'win32', event: 'erro', at: 'x' };
  assert.equal(buildEvent({ enabled: false }, base), null);
  const e = buildEvent({ enabled: true }, { ...base, code: 'SQLITE_BUSY: /home/x', total: 'R$ 50', customer: 'Maria' })!;
  assert.deepEqual(Object.keys(e).sort(), ['at', 'code', 'event', 'installationId', 'os', 'version']);
  assert.equal(e.code, 'SQLITE_BUSYhomex');
  assert.equal(buildEvent({ enabled: true }, { ...base, event: 'venda' }), null);
});
