/**
 * Turno de caixa por operador/terminal: abertura, suprimento, sangria, vendas,
 * fechamento com contagem por cédula e fechamento cego.
 * Ledger imutável: cada operação gera um movimento; o saldo é sempre derivado.
 * Portado de POSPDV server/finance.js (cash.open, cash.move, cash.close) e server/cash-context.js.
 */
import { check, isInt, isText, MAX_CENTS, sum } from '../shared/rules.ts';

export type PayMethod = 'dinheiro' | 'pix' | 'credito' | 'debito' | 'fiado';
export const PAY_METHODS: readonly PayMethod[] = ['dinheiro', 'pix', 'credito', 'debito', 'fiado'];
/** Formas que entram fisicamente ou eletronicamente no turno (fiado vira conta a receber). */
export const COUNTED_METHODS: readonly Exclude<PayMethod, 'fiado'>[] = ['dinheiro', 'pix', 'credito', 'debito'];

export const METHOD_LABEL: Record<PayMethod, string> = {
  dinheiro: 'Dinheiro',
  pix: 'Pix',
  credito: 'Cartão de crédito',
  debito: 'Cartão de débito',
  fiado: 'Fiado',
};

export type MoveKind = 'suprimento' | 'sangria' | 'venda' | 'estorno' | 'recebimento';

export interface CashMove {
  id: string;
  shiftId: string;
  kind: MoveKind;
  method: PayMethod;
  /** Sempre positivo; o sinal vem do tipo (sangria e estorno saem). */
  amount: number;
  reason: string;
  ref: string | null; // venda, devolução ou conta relacionada
  at: number;
}

export interface Denomination { value: number; qty: number }

export interface Reconciliation { method: PayMethod; counted: number; expected: number; difference: number }

export interface Shift {
  id: string;
  terminal: string;
  operatorId: string;
  opening: number;
  openedAt: number;
  blind: boolean;
  closedAt: number | null;
  counted?: number;
  denominations?: Denomination[] | null;
  expected?: number;
  difference?: number;
  reconciliation?: Reconciliation[];
  note?: string;
}

export interface CashBook {
  shifts: Shift[];
  moves: CashMove[];
}

export const emptyCashBook = (): CashBook => ({ shifts: [], moves: [] });

/** Cédulas e moedas do real, em centavos. */
export const DENOMINATIONS = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 25, 10, 5, 1] as const;

export function countCash(rows: readonly Denomination[]): number {
  check(
    Array.isArray(rows) &&
      rows.length <= DENOMINATIONS.length &&
      new Set(rows.map((r) => r.value)).size === rows.length &&
      rows.every((r) => (DENOMINATIONS as readonly number[]).includes(r.value) && isInt(r.qty, 0, 100_000)),
    'Contagem de cédulas ou moedas inválida',
  );
  const total = sum(rows.map((r) => r.value * r.qty));
  check(total <= MAX_CENTS, 'Contagem fora do limite');
  return total;
}

export function currentShift(book: CashBook, terminal: string): Shift | undefined {
  return book.shifts.find((s) => s.closedAt === null && s.terminal === terminal);
}

export function requireShift(book: CashBook, terminal: string): Shift {
  const s = currentShift(book, terminal);
  check(s, 'Abra o caixa antes de registrar movimentos');
  return s;
}

export function openShift(
  book: CashBook,
  p: { id: string; terminal: string; operatorId: string; opening: number; blind?: boolean },
  now: number,
): CashBook {
  if (book.shifts.some((s) => s.id === p.id)) return book; // reenvio idempotente
  check(isText(p.terminal, 40) && isText(p.operatorId, 80), 'Terminal ou operador inválido');
  check(!currentShift(book, p.terminal), 'Já existe caixa aberto neste terminal');
  check(isInt(p.opening), 'Fundo de troco inválido');
  const shift: Shift = {
    id: p.id,
    terminal: p.terminal,
    operatorId: p.operatorId,
    opening: p.opening,
    openedAt: now,
    blind: p.blind === true,
    closedAt: null,
  };
  return { ...book, shifts: [...book.shifts, shift] };
}

const sign = (m: CashMove) => (m.kind === 'sangria' || m.kind === 'estorno' ? -1 : 1);

export interface ShiftSummary {
  /** Entradas líquidas por forma (vendas + recebimentos − estornos). */
  byMethod: Record<PayMethod, number>;
  supplies: number;
  withdrawals: number;
  sales: number;
  /** Dinheiro esperado na gaveta. */
  expectedCash: number;
}

export function shiftSummary(book: CashBook, shift: Shift): ShiftSummary {
  const byMethod = Object.fromEntries(PAY_METHODS.map((m) => [m, 0])) as Record<PayMethod, number>;
  let supplies = 0;
  let withdrawals = 0;
  const sales = new Set<string>();
  for (const m of book.moves) {
    if (m.shiftId !== shift.id) continue;
    if (m.kind === 'suprimento') supplies += m.amount;
    else if (m.kind === 'sangria') withdrawals += m.amount;
    else {
      byMethod[m.method] += sign(m) * m.amount;
      if (m.kind === 'venda' && m.ref) sales.add(m.ref);
    }
  }
  return {
    byMethod,
    supplies,
    withdrawals,
    sales: sales.size,
    expectedCash: shift.opening + supplies - withdrawals + byMethod.dinheiro,
  };
}

function addMoves(book: CashBook, moves: CashMove[]): CashBook {
  return { ...book, moves: [...book.moves, ...moves] };
}

/** Suprimento (entrada de troco) ou sangria (retirada). Sangria não pode deixar a gaveta negativa. */
export function moveCash(
  book: CashBook,
  terminal: string,
  p: { id: string; kind: 'suprimento' | 'sangria'; amount: number; reason: string },
  now: number,
): CashBook {
  const old = book.moves.find((m) => m.id === p.id);
  if (old) {
    check(old.kind === p.kind && old.amount === p.amount, 'Reenvio divergente');
    return book;
  }
  const shift = requireShift(book, terminal);
  check(
    (p.kind === 'suprimento' || p.kind === 'sangria') && isInt(p.amount, 1) && isText(p.reason, 500),
    'Movimentação inválida: informe valor e motivo',
  );
  if (p.kind === 'sangria')
    check(shiftSummary(book, shift).expectedCash >= p.amount, 'Saldo em dinheiro insuficiente para a sangria');
  return addMoves(book, [
    { id: p.id, shiftId: shift.id, kind: p.kind, method: 'dinheiro', amount: p.amount, reason: p.reason.trim(), ref: null, at: now },
  ]);
}

/** Lança os pagamentos de uma venda concluída no turno aberto. Idempotente pela venda. */
export function recordSale(
  book: CashBook,
  terminal: string,
  saleId: string,
  payments: readonly { method: PayMethod; amount: number }[],
  now: number,
): CashBook {
  if (book.moves.some((m) => m.kind === 'venda' && m.ref === saleId)) return book;
  const shift = requireShift(book, terminal);
  check(payments.length > 0 && payments.every((p) => PAY_METHODS.includes(p.method) && isInt(p.amount)), 'Pagamento inválido');
  return addMoves(
    book,
    payments
      .filter((p) => p.amount > 0)
      .map((p, i) => ({
        id: `${saleId}:${i}`,
        shiftId: shift.id,
        kind: 'venda' as const,
        method: p.method,
        amount: p.amount,
        reason: 'Venda',
        ref: saleId,
        at: now,
      })),
  );
}

/** Estorno de devolução/cancelamento de venda paga; dinheiro exige saldo na gaveta. */
export function recordRefund(
  book: CashBook,
  terminal: string,
  p: { id: string; method: Exclude<PayMethod, 'fiado'>; amount: number; reason: string; ref: string },
  now: number,
): CashBook {
  if (book.moves.some((m) => m.id === p.id)) return book;
  const shift = requireShift(book, terminal);
  check(isInt(p.amount, 1) && isText(p.reason, 500), 'Estorno inválido');
  if (p.method === 'dinheiro')
    check(shiftSummary(book, shift).expectedCash >= p.amount, 'Saldo em dinheiro insuficiente para o estorno');
  return addMoves(book, [
    { id: p.id, shiftId: shift.id, kind: 'estorno', method: p.method, amount: p.amount, reason: p.reason.trim(), ref: p.ref, at: now },
  ]);
}

/** Recebimento de fiado no caixa (entra no turno pela forma usada). */
export function recordReceipt(
  book: CashBook,
  terminal: string,
  p: { id: string; method: Exclude<PayMethod, 'fiado'>; amount: number; ref: string; reason?: string },
  now: number,
): CashBook {
  if (book.moves.some((m) => m.id === p.id)) return book;
  const shift = requireShift(book, terminal);
  check(isInt(p.amount, 1), 'Recebimento inválido');
  return addMoves(book, [
    { id: p.id, shiftId: shift.id, kind: 'recebimento', method: p.method, amount: p.amount, reason: p.reason ?? 'Recebimento de fiado', ref: p.ref, at: now },
  ]);
}

export interface CloseInput {
  /** Dinheiro contado na gaveta. */
  counted: number;
  denominations?: Denomination[] | null;
  /** Contagem das demais formas (obrigatória no fechamento cego). */
  counts?: Partial<Record<Exclude<PayMethod, 'fiado'>, number>>;
  note?: string;
}

export function closeShift(book: CashBook, terminal: string, p: CloseInput, now: number): CashBook {
  const shift = requireShift(book, terminal);
  check(isInt(p.counted), 'Contagem inválida');
  if (p.denominations != null) check(countCash(p.denominations) === p.counted, 'Contagem por cédula diverge do total');
  check(p.note == null || (typeof p.note === 'string' && p.note.length <= 500), 'Observação inválida');
  const summary = shiftSummary(book, shift);
  let reconciliation: Reconciliation[] | undefined;
  if (shift.blind || p.counts !== undefined) {
    const counts = { ...p.counts, dinheiro: p.counted };
    check(
      COUNTED_METHODS.every((m) => Number.isSafeInteger(counts[m]) && Math.abs(counts[m] as number) <= MAX_CENTS),
      'Informe a contagem de todas as formas de pagamento',
    );
    reconciliation = COUNTED_METHODS.map((method) => {
      const expected = method === 'dinheiro' ? summary.expectedCash : summary.byMethod[method];
      const counted = counts[method] as number;
      return { method, counted, expected, difference: counted - expected };
    });
  }
  const closed: Shift = {
    ...shift,
    closedAt: now,
    counted: p.counted,
    denominations: p.denominations ?? null,
    expected: summary.expectedCash,
    difference: p.counted - summary.expectedCash,
    ...(reconciliation ? { reconciliation } : {}),
    note: p.note?.trim() ?? '',
  };
  return { ...book, shifts: book.shifts.map((s) => (s.id === shift.id ? closed : s)) };
}

/**
 * Resumo que o operador pode ver com o caixa aberto.
 * No fechamento cego os valores esperados ficam ocultos até o fechamento.
 */
export function operatorView(book: CashBook, shift: Shift) {
  const s = shiftSummary(book, shift);
  if (shift.blind && shift.closedAt === null)
    return { blind: true as const, sales: s.sales, supplies: s.supplies, withdrawals: s.withdrawals };
  return { blind: false as const, ...s };
}
