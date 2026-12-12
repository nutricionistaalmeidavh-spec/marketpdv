import { X509Certificate } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import forge from 'node-forge';

/** 825 dias: limite aceito pelo iOS para certificados TLS, inclusive de CA privada. */
export const VALID_DAYS = 825;
export const WARN_DAYS = 30;
const DAY = 86_400_000;

export interface LocalCertificate {
  /** Folha + CA, em PEM, para o servidor HTTPS/WSS. */
  cert: string;
  key: string;
  /** Só a CA, para o celular instalar e confiar. */
  ca: string;
}

export interface CertificateStatus {
  validTo: string | null;
  daysLeft: number | null;
  expired: boolean;
  expiringSoon: boolean;
}

/**
 * Gera uma CA local e um certificado de servidor para os IPs da loja.
 * A chave privada da CA é descartada: ninguém consegue emitir outro certificado com ela.
 */
export function generateLocalCertificate(ips: string[], now = Date.now()): LocalCertificate {
  const serial = () => '01' + forge.util.bytesToHex(forge.random.getBytesSync(16));
  const dates = (c: forge.pki.Certificate) => {
    c.validity.notBefore = new Date(now - DAY);
    c.validity.notAfter = new Date(now + VALID_DAYS * DAY);
  };
  const rootKeys = forge.pki.rsa.generateKeyPair(2048);
  const root = forge.pki.createCertificate();
  root.publicKey = rootKeys.publicKey;
  root.serialNumber = serial();
  dates(root);
  const rootAttrs = [{ name: 'commonName', value: 'MarketPDV CA local' }];
  root.setSubject(rootAttrs);
  root.setIssuer(rootAttrs);
  root.setExtensions([
    { name: 'basicConstraints', critical: true, cA: true, pathLenConstraint: 0 },
    { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  root.sign(rootKeys.privateKey, forge.md.sha256.create());

  const keys = forge.pki.rsa.generateKeyPair(2048);
  const leaf = forge.pki.createCertificate();
  leaf.publicKey = keys.publicKey;
  leaf.serialNumber = serial();
  dates(leaf);
  leaf.setSubject([{ name: 'commonName', value: 'MarketPDV local' }]);
  leaf.setIssuer(rootAttrs);
  leaf.setExtensions([
    { name: 'basicConstraints', critical: true, cA: false },
    { name: 'keyUsage', critical: true, digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: [
        { type: 2, value: 'localhost' },
        ...[...new Set(['127.0.0.1', ...ips])].map((ip) => ({ type: 7, ip })),
      ],
    },
  ]);
  leaf.sign(rootKeys.privateKey, forge.md.sha256.create());
  const ca = forge.pki.certificateToPem(root);
  return { cert: forge.pki.certificateToPem(leaf) + ca, key: forge.pki.privateKeyToPem(keys.privateKey), ca };
}

export function certificateStatus(cert: string | null | undefined, now = Date.now()): CertificateStatus | null {
  if (!cert) return null;
  try {
    const validTo = Date.parse(new X509Certificate(cert).validTo);
    const daysLeft = Math.floor((validTo - now) / DAY);
    return {
      validTo: new Date(validTo).toISOString(),
      daysLeft,
      expired: validTo <= now,
      expiringSoon: validTo > now && daysLeft <= WARN_DAYS,
    };
  } catch {
    return { validTo: null, daysLeft: null, expired: true, expiringSoon: false };
  }
}

/** Confere par certificado/chave importado antes de ligar a LAN. */
export function assertUsableCertificate(cert: string, key: string, now = Date.now()): void {
  if (typeof cert !== 'string' || typeof key !== 'string' || cert.length > 32_000 || key.length > 32_000)
    throw new Error('Certificado e chave inválidos');
  createSecureContext({ cert, key, minVersion: 'TLSv1.2' });
  const x = new X509Certificate(cert);
  if (Date.parse(x.validTo) <= now || Date.parse(x.validFrom) > now) throw new Error('Certificado fora da validade');
}
