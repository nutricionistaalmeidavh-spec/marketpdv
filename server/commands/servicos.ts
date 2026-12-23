// Edição da loja e ordens de serviço.
import { registerCommand } from '../commands.ts';
import { getSetting, nextNumber, setSetting, type Db } from '../db.ts';
import { check, ruleError } from '../errors.ts';
import { RuleError } from '../../src/features/shared/rules.ts';
import { DEFAULT_STORE, validateStore, type StoreProfile } from '../../src/features/edicao/edicao.ts';
import { validateOrder } from '../../src/features/servicos/ordens.ts';
import { getOrder } from '../modules/servicos/repo.ts';
import { loadCatalog } from '../modules/p1/repo.ts';

function rules<T>(fn: () => T): T {
  try { return fn(); } catch (e) { if (e instanceof RuleError) throw ruleError(e.message); throw e; }
}

export const storeProfile = (db: Db): StoreProfile => getSetting(db, 'store.profile', DEFAULT_STORE);

registerCommand({
  action: 'store.configure',
  permission: 'settings',
  parse: (v) => rules(() => validateStore(v)),
  run: ({ db }, d) => { setSetting(db, 'store.profile', d); return d; },
  entity: (d) => d.edition,
  auditDetail: (d) => ({ ...d }),
});

registerCommand({
  action: 'order.save',
  permission: 'sale',
  parse: (v) => rules(() => validateOrder(v)),
  run: ({ db, user, now }, d) => {
    const old = getOrder(db, d.id);
    check(!old || old.status === 'aberta' || old.status === 'concluida', 'Ordem encerrada não pode ser alterada');
    const catalog = new Map(loadCatalog(db, d.items.map((i) => i.productId)).map((p) => [p.id, p]));
    for (const i of d.items) {
      const p = catalog.get(i.productId);
      check(p?.active, 'Produto ou serviço inexistente ou inativo');
      check(p.unit === 'kg' || i.qty % 1000 === 0, `Quantidade fracionária inválida para ${p.name}`);
    }
    const status = d.done ? 'concluida' : 'aberta';
    db.prepare(
      `INSERT INTO service_orders(id,number,status,customer,phone,technician,description,items,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET status=excluded.status,customer=excluded.customer,phone=excluded.phone,technician=excluded.technician,
       description=excluded.description,items=excluded.items,updated_at=excluded.updated_at`,
    ).run(d.id, old?.number ?? nextNumber(db, 'service_order'), status, d.customer, d.phone, d.technician, d.description, JSON.stringify(d.items), user.id, now, now);
    return getOrder(db, d.id)!;
  },
  entity: (_d, r) => 'os:' + r.number,
  auditDetail: (d, r) => ({ status: r.status, items: d.items.length }),
});

registerCommand({
  action: 'order.cancel',
  permission: 'cancel',
  parse: (v) => {
    const d = (v ?? {}) as Record<string, unknown>;
    check(typeof d.id === 'string' && d.id.length <= 64, 'Ordem de serviço inválida');
    check(typeof d.reason === 'string' && d.reason.trim().length >= 3 && d.reason.length <= 500, 'Informe o motivo do cancelamento');
    return { id: d.id, reason: d.reason.trim() };
  },
  run: ({ db, now }, d) => {
    const o = getOrder(db, d.id);
    check(o, 'Ordem de serviço não encontrada');
    check(o.status === 'aberta' || o.status === 'concluida', 'Ordem encerrada não pode ser cancelada');
    db.prepare("UPDATE service_orders SET status = 'cancelada', cancel_reason = ?, updated_at = ? WHERE id = ?").run(d.reason, now, d.id);
    return { id: d.id, number: o.number };
  },
  entity: (_d, r) => 'os:' + r.number,
  auditDetail: (d) => ({ reason: d.reason }),
});
