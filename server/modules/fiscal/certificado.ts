// Certificado A1. Lido e regravado com uma senha própria do sistema: a senha digitada nunca é guardada.
import { randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import forge from 'node-forge';
import { check } from '../../errors.ts';
import { setSetting, type Db } from '../../db.ts';
import { cnpjValid, type CertInfo } from '../../../src/features/fiscal/fiscal.ts';
import { certDir } from './motor.ts';

export function openPfx(body: Buffer, password: string): { info: CertInfo; key: forge.pki.rsa.PrivateKey; chain: forge.pki.Certificate[] } {
  let p: forge.pkcs12.Pkcs12Pfx;
  try { p = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(body.toString('binary')), password); } catch { check(false, 'Não deu para abrir o certificado. Confira o arquivo .pfx e a senha'); throw 0; }
  const { pkcs8ShroudedKeyBag, keyBag, certBag } = forge.pki.oids, key = (p.getBags({ bagType: pkcs8ShroudedKeyBag })[pkcs8ShroudedKeyBag] ?? p.getBags({ bagType: keyBag })[keyBag] ?? [])[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  const certs = (p.getBags({ bagType: certBag })[certBag] ?? []).map((b) => b.cert).filter((c) => !!c);
  const own = key && certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n.equals(key.n));
  check(key && own, 'O arquivo não tem a chave do certificado. Use o certificado A1 (.pfx)');
  const cn = String(own.subject.getField('CN')?.value ?? ''), cnpj = /:(\d{14})\b/.exec(cn)?.[1] ?? '';
  check(cnpjValid(cnpj), 'Este certificado não é de empresa (e-CNPJ)');
  return { info: { cnpj, name: cn.replace(/:\d+$/, ''), until: own.validity.notAfter.toISOString() }, key, chain: [own, ...certs.filter((c) => c !== own)] };
}
export function installPfx(db: Db, body: Buffer, password: string, now: number): CertInfo {
  const dir = certDir(db); check(dir, 'Este computador não guarda certificado');
  const { info, key, chain } = openPfx(body, password);
  check(Date.parse(info.until) > now, 'Este certificado já venceu');
  const pass = randomBytes(24).toString('base64url'), der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(key, chain, pass, { algorithm: '3des' })).getBytes();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'certificado.pfx'); writeFileSync(file + '.novo', Buffer.from(der, 'binary'), { mode: 0o600 }); renameSync(file + '.novo', file);
  setSetting(db, 'fiscal.cert', { ...info, pass });
  return info;
}
