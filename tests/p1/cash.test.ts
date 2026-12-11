import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  closeShift, countCash, currentShift, emptyCashBook, moveCash, openShift, operatorView, recordRefund, recordSale, shiftSummary,
} from '../../src/features/cash/shift.ts';

const T = 'caixa-01';
const open = (blind = false) => openShift(emptyCashBook(), { id: 's1', terminal: T, operatorId: 'u1', opening: 10000, blind }, 1);

test('abre turno e impede segundo turno no mesmo terminal', () => {
  const b = open();
  assert.equal(currentShift(b, T)?.opening, 10000);
  assert.throws(() => openShift(b, { id: 's2', terminal: T, operatorId: 'u2', opening: 0 }, 2), /Já existe caixa aberto/);
  const b2 = openShift(b, { id: 's3', terminal: 'caixa-02', operatorId: 'u2', opening: 0 }, 2);
  assert.equal(b2.shifts.length, 2);
  assert.equal(openShift(b, { id: 's1', terminal: T, operatorId: 'u1', opening: 10000 }, 3), b);
});

test('suprimento, sangria e vendas compõem o dinheiro esperado', () => {
  let b = open();
  b = moveCash(b, T, { id: 'm1', kind: 'suprimento', amount: 5000, reason: 'Troco extra' }, 2);
  b = recordSale(b, T, 'v1', [{ method: 'dinheiro', amount: 3000 }, { method: 'pix', amount: 2000 }], 3);
  b = recordSale(b, T, 'v1', [{ method: 'dinheiro', amount: 3000 }], 3);
  b = moveCash(b, T, { id: 'm2', kind: 'sangria', amount: 12000, reason: 'Cofre' }, 4);
  const s = shiftSummary(b, currentShift(b, T)!);
  assert.equal(s.expectedCash, 10000 + 5000 + 3000 - 12000);
  assert.equal(s.byMethod.pix, 2000);
  assert.equal(s.sales, 1);
  assert.throws(() => moveCash(b, T, { id: 'm3', kind: 'sangria', amount: 6001, reason: 'x' }, 5), /insuficiente/);
  assert.throws(() => moveCash(b, T, { id: 'm4', kind: 'suprimento', amount: 100, reason: ' ' }, 5), /motivo/);
});

test('estorno em dinheiro reduz a gaveta', () => {
  let b = open();
  b = recordSale(b, T, 'v1', [{ method: 'dinheiro', amount: 2000 }], 2);
  b = recordRefund(b, T, { id: 'r1', method: 'dinheiro', amount: 500, reason: 'Devolução', ref: 'v1' }, 3);
  assert.equal(shiftSummary(b, currentShift(b, T)!).expectedCash, 11500);
});

test('contagem por cédula e fechamento com diferença', () => {
  assert.equal(countCash([{ value: 5000, qty: 2 }, { value: 25, qty: 4 }]), 10100);
  assert.throws(() => countCash([{ value: 300, qty: 1 }]), /inválida/);
  let b = open();
  b = recordSale(b, T, 'v1', [{ method: 'dinheiro', amount: 150 }], 2);
  assert.throws(() => closeShift(b, T, { counted: 10100, denominations: [{ value: 5000, qty: 1 }] }, 3), /diverge/);
  b = closeShift(b, T, { counted: 10100, denominations: [{ value: 5000, qty: 2 }, { value: 25, qty: 4 }] }, 3);
  const s = b.shifts[0];
  assert.equal(s.expected, 10150);
  assert.equal(s.difference, -50);
  assert.equal(currentShift(b, T), undefined);
});

test('fechamento cego esconde o esperado e exige todas as formas', () => {
  let b = open(true);
  b = recordSale(b, T, 'v1', [{ method: 'credito', amount: 4000 }, { method: 'dinheiro', amount: 1000 }], 2);
  const view = operatorView(b, currentShift(b, T)!);
  assert.equal(view.blind, true);
  assert.equal('expectedCash' in view, false);
  assert.throws(() => closeShift(b, T, { counted: 11000 }, 3), /todas as formas/);
  b = closeShift(b, T, { counted: 11000, counts: { pix: 0, credito: 3900, debito: 0 } }, 3);
  const rec = b.shifts[0].reconciliation!;
  assert.deepEqual(rec.find((r) => r.method === 'credito'), { method: 'credito', counted: 3900, expected: 4000, difference: -100 });
  assert.equal(rec.find((r) => r.method === 'dinheiro')!.difference, 0);
});
