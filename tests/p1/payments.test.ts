import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardSchedule, checkout } from '../../src/features/payments/checkout.ts';
import { buildPixPayload, crc16, normalizePixConfig } from '../../src/features/payments/pix.ts';
import { allocateCents } from '../../src/features/shared/rules.ts';

test('rateio sem perder centavo', () => {
  assert.deepEqual(allocateCents([1, 1, 1], 100), [34, 33, 33]);
  assert.deepEqual(allocateCents([0, 0], 0), [0, 0]);
});

test('pagamento misto com troco só sobre o dinheiro', () => {
  const r = checkout(10000, {}, {
    rows: [{ method: 'dinheiro', amount: 3000 }, { method: 'debito', amount: 5000 }, { method: 'pix', amount: 2000 }],
    cashReceived: 5000,
  });
  assert.equal(r.total, 10000);
  assert.equal(r.change, 2000);
  assert.deepEqual(r.payments.map((p) => p.method), ['dinheiro', 'debito', 'pix']);
  assert.throws(() => checkout(10000, {}, { rows: [{ method: 'pix', amount: 9000 }] }), /soma/);
  assert.throws(() => checkout(10000, {}, { rows: [{ method: 'dinheiro', amount: 10000 }], cashReceived: 5000 }), /não cobre/);
});

test('taxa de cartão repassada e parcelamento', () => {
  const fees = { credito: { bps: 299, fixed: 0, passed: false }, debito: { bps: 100, fixed: 10, passed: true }, creditPlans: [{ installments: 3, bps: 500, fixed: 0, passed: true }] };
  const d = checkout(10000, fees, { rows: [{ method: 'debito', amount: 10000 }], applyFees: true });
  assert.equal(d.passedFees, 110);
  assert.equal(d.total, 10110);
  const c = checkout(10000, fees, { rows: [{ method: 'credito', amount: 10000 }], applyFees: true, creditInstallments: 3 });
  assert.equal(c.total, 10500);
  assert.deepEqual(c.cardPlan, { installments: 3, gross: 10500, net: 10000, fee: 500, passed: true });
  assert.throws(() => checkout(10000, fees, { rows: [{ method: 'credito', amount: 10000 }], creditInstallments: 4 }), /não configurado/);
  const sched = cardSchedule('credito', 10500, 10000, '2026-01-31', 3, fees);
  assert.deepEqual(sched.map((s) => s.due), ['2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual(sched.map((s) => s.gross), [3500, 3500, 3500]);
  assert.equal(cardSchedule('debito', 1000, 990, '2026-12-11', 1, fees)[0].due, '2026-12-12');
});

test('fiado exige cliente e vencimento', () => {
  assert.throws(() => checkout(5000, {}, { rows: [{ method: 'fiado', amount: 5000 }] }), /cliente/);
  const r = checkout(5000, {}, { rows: [{ method: 'fiado', amount: 3000 }, { method: 'dinheiro', amount: 2000 }], fiado: { customerId: 'c1', due: '2027-01-10' } });
  assert.equal(r.deferred, 3000);
  assert.deepEqual(r.fiado, { customerId: 'c1', due: '2027-01-10' });
});

test('Pix copia e cola com CRC válido', () => {
  const cfg = { type: 'email' as const, key: 'Caixa@Mercado.com.br', name: 'Mercado São João', city: 'Belo Horizonte' };
  assert.equal(normalizePixConfig(cfg).name, 'MERCADO SAO JOAO');
  const p = buildPixPayload(cfg, 5496);
  assert.match(p, /^000201/);
  assert.ok(p.includes('540554.96'));
  assert.ok(p.includes('br.gov.bcb.pix'));
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
  assert.equal(crc16('123456789'), '29B1');
  assert.throws(() => normalizePixConfig({ ...cfg, type: 'cpf', key: '111.111.111-11' }), /inválida/);
});
