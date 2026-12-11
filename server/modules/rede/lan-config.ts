import type { Db } from '../../db.ts';
import { getSetting, setSetting } from '../../db.ts';
import { assertUsableCertificate, certificateStatus, generateLocalCertificate } from './certificate.ts';
import { lanAddresses } from './network.ts';

export interface LanConfig {
  enabled: boolean;
  port: number;
  cert?: string;
  key?: string;
  ca?: string;
}

export const DEFAULT_LAN_PORT = 4318;

export function lanConfig(db: Db): LanConfig {
  return getSetting<LanConfig>(db, 'lan', { enabled: false, port: DEFAULT_LAN_PORT });
}

/** O que a tela pode ver: nunca a chave privada. */
export function publicLan(db: Db, now = Date.now()) {
  const c = lanConfig(db);
  return {
    enabled: c.enabled,
    port: c.port,
    addresses: lanAddresses(),
    hasCertificate: !!c.cert,
    certificate: certificateStatus(c.cert, now),
    ca: c.ca ?? null,
  };
}

export function saveLan(db: Db, p: { enabled: boolean; port: number; generate?: boolean }, now = Date.now()) {
  const prev = lanConfig(db);
  let { cert, key, ca } = prev;
  if (p.generate) ({ cert, key, ca } = generateLocalCertificate(lanAddresses(), now));
  if (p.enabled && (!cert || !key)) throw new Error('Gere o certificado antes de ligar a rede local');
  if (cert && key) assertUsableCertificate(cert, key, now);
  setSetting(db, 'lan', { enabled: p.enabled, port: p.port, cert, key, ca });
  return publicLan(db, now);
}
