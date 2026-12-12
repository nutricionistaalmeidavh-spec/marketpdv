import { test } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { assertUsableCertificate, certificateStatus, generateLocalCertificate, VALID_DAYS } from '../../server/modules/rede/certificate.ts';

test('certificado local: cobre os IPs da loja, assinado pela CA, sem guardar chave da CA', () => {
  const now = Date.UTC(2026, 11, 11);
  const c = generateLocalCertificate(['192.168.0.10'], Date.now());
  const leaf = new X509Certificate(c.cert);
  const ca = new X509Certificate(c.ca);
  assert.equal(leaf.checkIssued(ca), true);
  assert.match(leaf.subjectAltName ?? '', /IP Address:192\.168\.0\.10/);
  assert.match(leaf.subjectAltName ?? '', /DNS:localhost/);
  assert.equal(ca.ca, true);
  assert.equal((c as unknown as Record<string, unknown>).caKey, undefined);
  assertUsableCertificate(c.cert, c.key);
  const s = certificateStatus(c.cert)!;
  assert.equal(s.expired, false);
  assert.ok(s.daysLeft! >= VALID_DAYS - 1);
  assert.equal(certificateStatus(c.cert, Date.now() + (VALID_DAYS - 10) * 86_400_000)!.expiringSoon, true);
  assert.equal(certificateStatus('lixo')!.expired, true);
  assert.equal(certificateStatus(null), null);
  void now;
});
