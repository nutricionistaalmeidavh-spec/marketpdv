// Garantia: consulta por cliente, número de série ou OS.
import type { Db } from '../../db.ts';

type Row = Record<string, any>;
export const hasWarranty = (db: Db, orderId: string, today: string) => !!db.prepare('SELECT 1 FROM service_order_warranties WHERE order_id = ? AND until >= ? LIMIT 1').get(orderId, today);

export interface WarrantyHit { id: string; number: number; customer: string; phone: string; address: string; completedAt: number; items: { sku: string; name: string; until: string | null; serials: string[] }[]; claims: number[] }
export function findWarranties(db: Db, query: string): WarrantyHit[] {
  const q = query.trim(), like = `%${q.replace(/[\\%_]/g, '\\$&')}%`, digits = q.replace(/\D/g, '');
  const rows = db.prepare(`SELECT id,number,customer,phone,address,completed_at FROM service_orders o WHERE o.completed_at IS NOT NULL AND o.coverage <> 'garantia'
    AND (EXISTS (SELECT 1 FROM service_order_warranties w WHERE w.order_id = o.id) OR EXISTS (SELECT 1 FROM service_order_serials x WHERE x.order_id = o.id))
    AND (?1 = '' OR o.customer LIKE ?2 ESCAPE '\\' OR CAST(o.number AS TEXT) = ?1 OR (length(?3) >= 4 AND replace(replace(replace(replace(o.phone,' ',''),'-',''),'(',''),')','') LIKE '%' || ?3 || '%')
      OR EXISTS (SELECT 1 FROM service_order_serials x WHERE x.order_id = o.id AND x.serial LIKE ?2 ESCAPE '\\'))
    ORDER BY o.completed_at DESC LIMIT 50`).all(q, like, digits) as Row[];
  const items = db.prepare(`SELECT p.id sku, trim(p.name || ' ' || p.detail) name, w.until FROM products p LEFT JOIN service_order_warranties w ON w.sku = p.id AND w.order_id = ?1
    WHERE p.id IN (SELECT sku FROM service_order_warranties WHERE order_id = ?1 UNION SELECT sku FROM service_order_serials WHERE order_id = ?1) ORDER BY 2`);
  const serials = db.prepare('SELECT serial FROM service_order_serials WHERE order_id = ? AND sku = ? ORDER BY serial'), claims = db.prepare("SELECT number FROM service_orders WHERE coverage = 'garantia' AND coverage_ref = ? AND status <> 'cancelada' ORDER BY number");
  return rows.map((r) => ({ id: r.id, number: r.number, customer: r.customer, phone: r.phone, address: r.address, completedAt: r.completed_at, claims: (claims.all(r.id) as Row[]).map((c) => c.number), items: (items.all(r.id) as Row[]).map((i) => ({ sku: i.sku, name: i.name, until: i.until, serials: (serials.all(r.id, i.sku) as Row[]).map((s) => s.serial) })) }));
}
