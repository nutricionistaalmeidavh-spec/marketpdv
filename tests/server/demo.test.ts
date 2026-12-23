import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../../server/demo.ts';
import { listOrders } from '../../server/modules/servicos/repo.ts';
import { profitReport, technicianPay } from '../../server/modules/servicos/lucro.ts';
import { localDate } from '../../src/features/shared/rules.ts';
import { freshDb, makeUser } from './helpers.ts';

test('demonstração nasce completa em qualquer dia e hora, e nunca toca um banco em uso', () => {
  for (const at of ['2026-12-23T10:00:00-03:00', '2027-01-01T00:10:00-03:00', '2027-02-28T23:50:00-03:00', '2027-03-31T14:00:00-03:00']) {
    const db = freshDb(), now = Date.parse(at); assert.equal(seedDemo(db, now), true, at);
    const l = listOrders(db), s = new Set(l.map((o) => o.status)); for (const k of ['orcamento', 'autorizada', 'execucao', 'concluida', 'faturada'] as const) assert.ok(s.has(k), `${at}: ${k}`);
    assert.ok(l.some((o) => o.field?.toReview) && l.some((o) => o.coverage === 'contrato'));
    const r = profitReport(db, now - 60 * 86_400_000, now + 1); assert.ok(r.length >= 8 && r.every((x) => !x.missingCost && x.profit > 0)); assert.equal(technicianPay(db, 0, now + 1).length, 2);
    assert.equal((db.prepare('SELECT COUNT(*) n FROM (SELECT sku FROM stock_balance GROUP BY sku HAVING SUM(qty) < 0)').get() as any).n, 0, at + ': estoque negativo');
    assert.equal((db.prepare('SELECT COUNT(*) n FROM cash_shifts WHERE closed_at IS NOT NULL AND difference <> 0').get() as any).n <= 1, true); assert.ok(localDate(now));
    assert.equal(seedDemo(db, now), false);
  }
  const real = freshDb(); makeUser(real, 'dono', 'admin'); assert.equal(seedDemo(real), false); assert.equal(listOrders(real).length, 0);
});
