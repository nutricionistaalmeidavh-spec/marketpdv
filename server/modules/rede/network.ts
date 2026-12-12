import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';

/** Endereço de rede privada (RFC 1918) ou loopback. Tudo fora disso é recusado na LAN. */
export function privateAddress(ip: string | undefined | null): boolean {
  const v = String(ip ?? '').replace(/^::ffff:/, '');
  if (v === '::1') return true;
  if (isIP(v) !== 4) return false;
  const [a, b] = v.split('.').map(Number);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function loopbackAddress(ip: string | undefined | null): boolean {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String(ip ?? ''));
}

export function loopbackHost(host: string | undefined | null): boolean {
  return /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host ?? '');
}

/** Endereços IPv4 privados desta máquina, para montar o QR de pareamento. */
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((x): x is NonNullable<typeof x> => !!x && !x.internal && x.family === 'IPv4' && privateAddress(x.address))
    .map((x) => x.address);
}

/**
 * Regra de acesso por rota: administração só pela própria máquina (127.0.0.1 + Host local);
 * rotas de dispositivo aceitam a LAN privada, e só com a LAN ligada.
 */
export function routeAllowed(
  scope: 'admin' | 'dispositivo',
  req: { remoteAddress?: string | null; host?: string | null },
  lanEnabled: boolean,
): boolean {
  const local = loopbackAddress(req.remoteAddress) && loopbackHost(req.host);
  if (scope === 'admin') return local;
  return local || (lanEnabled && privateAddress(req.remoteAddress));
}
