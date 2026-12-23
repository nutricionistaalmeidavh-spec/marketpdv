// Prova do módulo instalado, sem internet: monta, assina e valida notas no esquema oficial e gera o PDF.
// Uso: MARKETPDV_FISCAL=<pasta do módulo> node fiscal/prova.ts
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import forge from 'node-forge';
import { openDb } from '../server/db.ts';
import { installPfx } from '../server/modules/fiscal/certificado.ts';
import { createEngine } from '../server/modules/fiscal/motor.ts';
import type { NoteDoc, NoteRef } from '../server/modules/fiscal/nota.ts';
import type { FiscalKind, Issuer, NoteItem, TaxProfile } from '../src/features/fiscal/fiscal.ts';

const dir = mkdtempSync(join(tmpdir(), 'prova fiscal ção-')), db = openDb(join(dir, 'loja.db'));
try {
  const k = forge.pki.rsa.generateKeyPair(2048), c = forge.pki.createCertificate(); c.publicKey = k.publicKey; c.serialNumber = '01'; c.validity.notBefore = new Date(Date.now() - 864e5); c.validity.notAfter = new Date(Date.now() + 90 * 864e5);
  const who = [{ name: 'countryName', value: 'BR' }, { name: 'commonName', value: 'LOJA EXEMPLO:11222333000181' }]; c.setSubject(who); c.setIssuer(who); c.sign(k.privateKey, forge.md.sha256.create());
  installPfx(db, Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], 'x', { algorithm: '3des' })).getBytes(), 'binary'), 'x', Date.now());
  const engine = createEngine(() => db); assert.deepEqual(engine.missing(), []);
  const place = { street: 'Rua São José', number: '120', complement: '', district: 'Centro', cityCode: '3543402', city: 'Ribeirão Preto', uf: 'SP', zip: '14010000' };
  const issuer: Issuer = { ...place, cnpj: '11222333000181', name: 'LOJA EXEMPLO', tradeName: '', ie: '110042490114', im: '', phone: '', crt: '1' };
  const profile: TaxProfile = { id: 'p', name: 'p', kind: 'produto', cfop: '5102', origin: '0', icms: '102', icmsRate: 0, icmsReduction: 0, pis: '49', pisRate: 0, cofins: '49', cofinsRate: 0, service: '140601', cityService: '', nbs: '', issRetained: false, issRate: 0, totalTax: 60000, indOp: '', ibscbs: null, reviewedBy: 'prova', reviewedAt: '' };
  const item = (x: Partial<NoteItem> = {}): NoteItem => ({ productId: '1', code: '1', ean: null, name: 'Câmera', unit: 'un', service: false, unitPrice: 10000, qty: 2000, total: 20000, discount: 500, net: 19500, ncm: '85258929', cest: '', profile, ...x });
  const doc = (x: Partial<NoteDoc> = {}): NoteDoc => ({ issuer, recipient: { ...place, doc: '11444777000161', name: 'Cliente & Cia', ie: '', email: '' }, items: [item()], gross: 20000, discount: 500, total: 19500, payments: [{ method: 'pix', amount: 19500 }], pixDynamic: false, at: Date.now(), code: '48213377', info: 'Prova', offline: null, ...x });
  let number = 0; const ref = (kind: FiscalKind, d: NoteDoc): NoteRef => ({ kind, env: 'homologacao', series: 1, number: ++number, doc: d });
  const normal: TaxProfile = { ...profile, icms: '00', icmsRate: 180000, pis: '01', pisRate: 6500, cofins: '01', cofinsRate: 30000, ibscbs: { cst: '000', cClass: '000001', ibsUf: 1000, ibsMun: 0, cbs: 9000 } };
  const cases: [string, NoteRef][] = [['NFC-e', ref('nfce', doc({ recipient: null }))], ['NFC-e sem internet', ref('nfce', doc({ recipient: null, offline: { at: Date.now(), reason: 'Sem comunicação com a SEFAZ' } }))], ['NF-e', ref('nfe', doc())], ['NF-e com IBS/CBS', ref('nfe', doc({ issuer: { ...issuer, crt: '3' }, items: [item({ profile: normal })] }))]];
  for (const [name, r] of cases) { const { xml, key } = await engine.prepare(r); assert.match(key, /^\d{44}$/); assert.match(xml, /<dhEmi>[^<]+-03:00/); assert.match(xml, /<Signature/); const pdf = await engine.pdf(r, xml, false); console.log(`${name}: assinada, válida no esquema, PDF com ${pdf.length} bytes`); }
  await engine.prepare(ref('nfse', doc({ items: [item({ service: true, profile: { ...profile, kind: 'servico' } })] }))); console.log('NFS-e: declaração montada');
  await assert.rejects(engine.prepare(ref('nfe', doc({ items: [item({ ncm: '1' })] })))); console.log('NCM inválido: recusado antes do envio');
} finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
