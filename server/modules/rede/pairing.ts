import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { DeviceRole, DeviceStore } from './devices.ts';
import { DEVICE_ROLES, normalizeDeviceName } from './devices.ts';

export interface PairingTicket {
  /** Vai no QR, dentro do fragmento da URL (não chega a logs de servidor nem proxy). */
  code: string;
  /** Mostrado só na tela do caixa; o operador digita no celular. */
  pin: string;
  role: DeviceRole;
  expiresAt: number;
}

interface Pending {
  pin: string;
  role: DeviceRole;
  name: string;
  createdBy: string;
  expiresAt: number;
  attempts: number;
}

export const PAIRING_TTL_MS = 5 * 60 * 1000;
export const MAX_PIN_ATTEMPTS = 5;

/**
 * Pareamento por QR + PIN. O QR sozinho não basta (alguém pode fotografar a tela de longe);
 * o PIN sozinho não basta (6 dígitos são adivinháveis). Cada código vale uma vez,
 * expira em 5 minutos e morre depois de 5 PINs errados.
 */
export function createPairings(
  devices: Pick<DeviceStore, 'create'>,
  { now = Date.now, ttl = PAIRING_TTL_MS, limit = 20 }: { now?: () => number; ttl?: number; limit?: number } = {},
) {
  const pending = new Map<string, Pending>();
  const prune = () => {
    for (const [code, p] of pending) if (p.expiresAt <= now()) pending.delete(code);
  };
  return {
    issue(input: { role: DeviceRole; name: string; createdBy: string }): PairingTicket {
      prune();
      if (!DEVICE_ROLES.includes(input.role)) throw new Error('Perfil de dispositivo inválido');
      if (pending.size >= limit) throw new Error('Muitos pareamentos pendentes; aguarde a expiração');
      const name = normalizeDeviceName(input.name);
      const code = randomBytes(32).toString('hex');
      const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const expiresAt = now() + ttl;
      pending.set(code, { pin, role: input.role, name, createdBy: input.createdBy, expiresAt, attempts: 0 });
      return { code, pin, role: input.role, expiresAt };
    },
    /** Celular envia código (do QR) + PIN. Sucesso devolve o token do dispositivo, uma única vez. */
    consume(code: unknown, pin: unknown): { ok: true; token: string; deviceId: string; role: DeviceRole } | { ok: false; reason: string } {
      prune();
      if (typeof code !== 'string' || typeof pin !== 'string') return { ok: false, reason: 'Pareamento inválido' };
      const p = pending.get(code);
      if (!p) return { ok: false, reason: 'QR expirado ou já usado; gere outro no caixa' };
      const ok = /^\d{6}$/.test(pin) && timingSafeEqual(Buffer.from(pin), Buffer.from(p.pin));
      if (!ok) {
        p.attempts++;
        if (p.attempts >= MAX_PIN_ATTEMPTS) {
          pending.delete(code);
          return { ok: false, reason: 'PIN errado muitas vezes; gere outro QR no caixa' };
        }
        return { ok: false, reason: 'PIN incorreto' };
      }
      pending.delete(code);
      const { device, token } = devices.create({ name: p.name, role: p.role, createdBy: p.createdBy });
      return { ok: true, token, deviceId: device.id, role: device.role };
    },
    cancel(code: string) {
      pending.delete(code);
    },
    pendingCount() {
      prune();
      return pending.size;
    },
  };
}

/** URL que vai no QR. O código fica no fragmento (#), que o navegador não envia ao servidor. */
export function pairingUrl(host: string, port: number, code: string): string {
  return `https://${host}:${port}/movel/#parear=${code}`;
}
