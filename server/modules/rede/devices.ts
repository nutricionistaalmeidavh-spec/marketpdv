import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type DeviceRole = 'caixa' | 'movel';
export const DEVICE_ROLES: readonly DeviceRole[] = ['caixa', 'movel'];

export interface Device {
  id: string;
  name: string;
  role: DeviceRole;
  createdBy: string;
  createdAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
  revokedBy: string | null;
}

/** O que cada perfil de dispositivo pode fazer. Validado no servidor, nunca só na tela. */
export const DEVICE_PERMISSIONS: Record<DeviceRole, readonly string[]> = {
  caixa: ['produto.consultar', 'estoque.consultar', 'venda.registrar', 'caixa.operar'],
  movel: ['produto.consultar', 'estoque.consultar', 'inventario.contar', 'recebimento.conferir'],
};

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

interface Row {
  id: string;
  name: string;
  role: DeviceRole;
  token_hash: string;
  created_by: string;
  created_at: number;
  last_seen_at: number | null;
  revoked_at: number | null;
  revoked_by: string | null;
}

const toDevice = (r: Row): Device => ({
  id: r.id,
  name: r.name,
  role: r.role,
  createdBy: r.created_by,
  createdAt: r.created_at,
  lastSeenAt: r.last_seen_at,
  revokedAt: r.revoked_at,
  revokedBy: r.revoked_by,
});

export function normalizeDeviceName(name: unknown): string {
  const v = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  if (!v || v.length > 60) throw new Error('Nome do dispositivo deve ter de 1 a 60 caracteres');
  return v;
}

/**
 * Registro de dispositivos pareados. O token só existe na memória do aparelho;
 * aqui fica o SHA-256 dele, comparado em tempo constante.
 */
export function createDeviceStore(db: DatabaseSync, now: () => number = Date.now) {
  const byHash = db.prepare('SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL');
  const touch = db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?');
  return {
    /** Cria a credencial e devolve o token uma única vez. */
    create(input: { name: string; role: DeviceRole; createdBy: string }): { device: Device; token: string } {
      if (!DEVICE_ROLES.includes(input.role)) throw new Error('Perfil de dispositivo inválido');
      const name = normalizeDeviceName(input.name);
      const token = randomBytes(32).toString('hex');
      const id = randomUUID();
      db.prepare(
        'INSERT INTO devices (id, name, role, token_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(id, name, input.role, hashToken(token), input.createdBy, now());
      return { device: this.get(id)!, token };
    },
    get(id: string): Device | null {
      const r = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as Row | undefined;
      return r ? toDevice(r) : null;
    },
    list(): Device[] {
      return (db.prepare('SELECT * FROM devices ORDER BY created_at DESC').all() as unknown as Row[]).map(toDevice);
    },
    /** Devolve o dispositivo ativo dono do token, ou null. */
    authenticate(token: unknown): Device | null {
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
      const h = hashToken(token);
      const r = byHash.get(h) as Row | undefined;
      if (!r || !timingSafeEqual(Buffer.from(r.token_hash, 'hex'), Buffer.from(h, 'hex'))) return null;
      const at=now();
      if(r.last_seen_at==null||at-r.last_seen_at>=60000){touch.run(at,r.id);return toDevice({...r,last_seen_at:at});}
      return toDevice(r);
    },
    /** Revogação é imediata: a próxima checagem do WebSocket derruba a conexão. */
    revoke(id: string, by: string): boolean {
      const res = db
        .prepare('UPDATE devices SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL')
        .run(now(), by, id);
      return Number(res.changes) === 1;
    },
    can(device: Device | null, action: string): boolean {
      return !!device && device.revokedAt == null && DEVICE_PERMISSIONS[device.role].includes(action);
    },
  };
}
export type DeviceStore = ReturnType<typeof createDeviceStore>;
