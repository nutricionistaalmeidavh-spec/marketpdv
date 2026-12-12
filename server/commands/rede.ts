// P3 Rede: pareamento e revogação de dispositivos, configuração da LAN, inventário pelo celular.
import { randomUUID } from 'node:crypto';
import { registerCommand } from '../commands.ts';
import type { Db } from '../db.ts';
import { check, ruleError } from '../errors.ts';
import { createDeviceStore, DEVICE_ROLES, type DeviceRole } from '../modules/rede/devices.ts';
import { createPairings, pairingUrl } from '../modules/rede/pairing.ts';
import { lanConfig, saveLan } from '../modules/rede/lan-config.ts';
import { lanAddresses } from '../modules/rede/network.ts';
import { emitChange } from '../modules/rede/events.ts';
import { checkReceiving, closeInventory, validateCount, type CountEntry } from '../modules/rede/inventario.ts';
import { port } from '../modules/ports.ts';

const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw ruleError('Dados inválidos');
  return v as Record<string, unknown>;
};
const str = (v: unknown, label: string, max = 64) => {
  check(typeof v === 'string' && v.length > 0 && v.length <= max, label + ' inválido');
  return v;
};

// Pareamentos pendentes vivem só na memória (expiram em 5 min); um conjunto por banco.
const pairingsByDb = new WeakMap<Db, ReturnType<typeof createPairings>>();
export function pairingsFor(db: Db) {
  let p = pairingsByDb.get(db);
  if (!p) pairingsByDb.set(db, (p = createPairings(createDeviceStore(db))));
  return p;
}

registerCommand({
  action: 'device.pair',
  permission: 'settings',
  parse: (v) => {
    const d = obj(v);
    check(DEVICE_ROLES.includes(d.role as DeviceRole), 'Perfil de dispositivo inválido');
    return { role: d.role as DeviceRole, name: str(d.name, 'Nome', 60) };
  },
  run: ({ db, user }, d) => {
    const t = pairingsFor(db).issue({ ...d, createdBy: user.id });
    const lan = lanConfig(db);
    return { ...t, lanEnabled: lan.enabled, urls: lanAddresses().map((ip) => pairingUrl(ip, lan.port, t.code)) };
  },
  // Código e PIN só aparecem uma vez e não ficam guardados para reenvio nem na auditoria.
  secretResult: true,
  auditDetail: (d) => ({ role: d.role, name: d.name }),
});

registerCommand({
  action: 'device.revoke',
  permission: 'settings',
  parse: (v) => ({ id: str(obj(v).id, 'Dispositivo') }),
  run: ({ db, user, now }, d) => {
    const store = createDeviceStore(db, () => now);
    check(store.get(d.id), 'Dispositivo não encontrado');
    const changed = store.revoke(d.id, user.id);
    if (changed) emitChange('dispositivos');
    return { id: d.id, revoked: true };
  },
  entity: (d) => d.id,
});

registerCommand({
  action: 'lan.configure',
  permission: 'settings',
  parse: (v) => {
    const d = obj(v);
    check(typeof d.enabled === 'boolean', 'Informe se a rede local fica ligada');
    check(Number.isInteger(d.port) && (d.port as number) >= 1024 && (d.port as number) <= 65535, 'Porta inválida (1024 a 65535)');
    check(d.generate === undefined || typeof d.generate === 'boolean', 'Opção de certificado inválida');
    return { enabled: d.enabled as boolean, port: d.port as number, generate: d.generate === true };
  },
  run: ({ db, now }, d) => {
    try {
      return saveLan(db, d, now);
    } catch (e) {
      throw ruleError((e as Error).message);
    }
  },
  auditDetail: (d) => ({ enabled: d.enabled, port: d.port, generate: d.generate }),
});

registerCommand({
  action: 'inventario.abrir',
  permission: 'stock',
  parse: (v) => {
    const d = obj(v);
    check(d.kind === 'inventario' || d.kind === 'recebimento', 'Tipo de contagem inválido');
    if (d.kind === 'recebimento') str(d.reference, 'Pedido de compra');
    if (d.category != null) str(d.category, 'Categoria');
    return { kind: d.kind as 'inventario' | 'recebimento', reference: (d.reference as string) ?? null, category: (d.category as string) ?? null };
  },
  run: ({ db, user, now }, d) => {
    const id = randomUUID();
    db.prepare('INSERT INTO inventory_sessions(id,kind,reference,category,opened_by,opened_at) VALUES(?,?,?,?,?,?)').run(
      id, d.kind, d.reference, d.category, user.id, now,
    );
    return { id, ...d };
  },
  entity: (_d, r) => r.id,
});

const openSession = (db: Db, id: string) => {
  const s = db.prepare('SELECT * FROM inventory_sessions WHERE id = ?').get(id) as
    | { id: string; kind: 'inventario' | 'recebimento'; reference: string | null; category: string | null; closed_at: number | null }
    | undefined;
  check(s, 'Contagem não encontrada');
  check(s.closed_at == null, 'Contagem já encerrada');
  return s;
};

export const countsOf = (db: Db, sessionId: string): CountEntry[] =>
  (db.prepare('SELECT id, product_id, qty_milli, mode, counted_at FROM inventory_counts WHERE session_id = ? ORDER BY counted_at, rowid').all(sessionId) as {
    id: string; product_id: string; qty_milli: number; mode: 'somar' | 'definir'; counted_at: number;
  }[]).map((r) => ({ id: r.id, productId: r.product_id, qtyMilli: r.qty_milli, mode: r.mode, countedAt: r.counted_at }));

registerCommand({
  action: 'inventario.contar',
  permission: 'stock',
  parse: (v) => {
    const d = obj(v);
    return {
      sessionId: str(d.sessionId, 'Contagem'),
      productId: str(d.productId, 'Produto'),
      qtyMilli: d.qtyMilli as number,
      mode: d.mode as 'somar' | 'definir',
      deviceId: typeof d.deviceId === 'string' ? d.deviceId : null,
    };
  },
  run: ({ db, user, now, commandId }, d) => {
    const session = openSession(db, d.sessionId);
    const product = port('products')(db).find(p=>p.id===d.productId&&p.active!==false);
    check(product,'Produto inexistente ou inativo');
    check(!session.category||(product as {category?:string}).category===session.category,'Produto fora da categoria do inventário');
    check(product.unit!=='un'||d.qtyMilli%1000===0,'Quantidade fracionária inválida para unidade');
    try {
      validateCount({ id: commandId, productId: d.productId, qtyMilli: d.qtyMilli, mode: d.mode, countedAt: now });
    } catch (e) {
      throw ruleError((e as Error).message);
    }
    db.prepare('INSERT INTO inventory_counts(id,session_id,product_id,qty_milli,mode,device_id,counted_by,counted_at) VALUES(?,?,?,?,?,?,?,?)').run(
      commandId, d.sessionId, d.productId, d.qtyMilli, d.mode, d.deviceId, user.id, now,
    );
    return { id: commandId };
  },
  entity: (d) => d.sessionId,
});

registerCommand({
  action: 'inventario.fechar',
  permission: 'stock',
  parse: (v) => {
    const d = obj(v);
    check(d.zerarNaoContados === undefined || typeof d.zerarNaoContados === 'boolean', 'Opção inválida');
    return { sessionId: str(d.sessionId, 'Contagem'), zerarNaoContados: d.zerarNaoContados === true };
  },
  // Zerar o que ninguém contou mexe em muito estoque de uma vez: exige gerente.
  approval: (_c, d) => (d.zerarNaoContados ? { reason: 'Zerar itens não contados exige aprovação de gerente', permission: 'stock' } : null),
  run: ({ db, user, now }, d) => {
    const s = openSession(db, d.sessionId);
    const counts = countsOf(db, s.id);
    let result: unknown;
    if (s.kind === 'inventario') {
      const stock = port('stock');
      const products = port('products')(db).filter((p) => p.active !== false && (!s.category || (p as { category?: string }).category === s.category));
      const ids = new Set([...products.map((p) => p.id), ...counts.map((c) => c.productId)]);
      const expected = new Map([...ids].map((id) => [id, stock(db, id)?.qtyMilli ?? 0]));
      const r = closeInventory(s.id, expected, counts, { zerarNaoContados: d.zerarNaoContados });
      if (r.adjustments.length) port('applyAdjustments')(db, r.adjustments, { userId: user.id, now });
      result = r;
      emitChange('estoque');
    } else {
      const ordered = port('purchaseOrder')(db, s.reference!);
      check(ordered, 'Pedido de compra não encontrado');
      result = checkReceiving(ordered, counts);
    }
    db.prepare('UPDATE inventory_sessions SET closed_by = ?, closed_at = ?, result = ? WHERE id = ?').run(user.id, now, JSON.stringify(result), s.id);
    return result;
  },
  entity: (d) => d.sessionId,
});
