/**
 * Fechamento de pagamento: misto (dinheiro + cartão + Pix + fiado), troco só sobre o dinheiro,
 * taxas de cartão (percentual em bps e/ou fixa, repassadas ou absorvidas), parcelado 2–12x
 * e previsão de recebimento. Portado de POSPDV src/checkout-model.js e server/card-forecast.js.
 */
import { addMonths, allocateCents, check, isDate, isInt, MAX_CENTS, sum } from '../shared/rules.ts';
import { PAY_METHODS, type PayMethod } from '../cash/shift.ts';

export interface FeeRule {
  /** Taxa percentual em pontos-base (299 = 2,99%). */
  bps: number;
  /** Taxa fixa em centavos por transação. */
  fixed: number;
  /** true: a taxa é repassada ao cliente (soma no total). */
  passed: boolean;
}
export interface CreditPlan extends FeeRule { installments: number }

export interface FeeConfig {
  credito: FeeRule;
  debito: FeeRule;
  creditPlans?: CreditPlan[];
  /** Dias até o crédito à vista/débito cair na conta (previsão). */
  creditDays?: number;
  debitDays?: number;
}

const zero: FeeRule = { bps: 0, fixed: 0, passed: false };
export const DEFAULT_FEES: FeeConfig = { credito: zero, debito: zero, creditPlans: [], creditDays: 30, debitDays: 1 };

const ruleOk = (r: FeeRule) => isInt(r.bps, 0, 10_000) && isInt(r.fixed) && typeof r.passed === 'boolean';

export function normalizeFees(input: Partial<FeeConfig> = {}): FeeConfig {
  const credito = { ...zero, ...input.credito };
  const debito = { ...zero, ...input.debito };
  check(ruleOk(credito) && ruleOk(debito), 'Taxa de cartão inválida');
  const plans = input.creditPlans ?? [];
  check(Array.isArray(plans) && plans.length <= 11, 'Planos de parcelamento inválidos');
  const seen = new Set<number>();
  for (const p of plans) {
    check(isInt(p.installments, 2, 12) && !seen.has(p.installments) && ruleOk(p), 'Plano de parcelamento inválido');
    seen.add(p.installments);
  }
  const creditDays = input.creditDays ?? 30;
  const debitDays = input.debitDays ?? 1;
  check(isInt(creditDays, 0, 60) && isInt(debitDays, 0, 60), 'Prazo de recebimento inválido');
  return {
    credito,
    debito,
    creditPlans: [...plans].sort((a, b) => a.installments - b.installments).map((p) => ({ ...p })),
    creditDays,
    debitDays,
  };
}

export interface PaymentRow { method: PayMethod; amount: number }

export interface CheckoutRequest {
  rows: PaymentRow[];
  /** Valor entregue pelo cliente em dinheiro (para troco). Padrão: a parcela em dinheiro. */
  cashReceived?: number;
  creditInstallments?: number;
  /** Aplicar taxas de cartão configuradas. */
  applyFees?: boolean;
  /** Obrigatório quando houver fiado. */
  fiado?: { customerId: string; due: string };
}

export interface CardPlanResult {
  installments: number;
  gross: number;
  net: number;
  fee: number;
  passed: boolean;
}

export interface CheckoutResult {
  /** Total final (inclui taxas repassadas). */
  total: number;
  payments: { method: PayMethod; amount: number; base: number }[];
  fees: { method: PayMethod; base: number; amount: number; passed: boolean }[];
  feeTotal: number;
  passedFees: number;
  cashReceived: number;
  change: number;
  /** Valor lançado como conta a receber do cliente. */
  deferred: number;
  fiado: { customerId: string; due: string } | null;
  cardPlan: CardPlanResult | null;
  acquirer?:string;
}

export function checkout(total: number, fees: Partial<FeeConfig>, req: CheckoutRequest): CheckoutResult {
  check(isInt(total, 1), 'Venda sem valor');
  const rows = req.rows;
  check(
    Array.isArray(rows) &&
      rows.length > 0 &&
      rows.length <= 20 &&
      rows.every((r) => r && PAY_METHODS.includes(r.method) && isInt(r.amount)) &&
      sum(rows.map((r) => r.amount)) === total,
    'A soma dos pagamentos deve ser igual ao total',
  );
  const grouped = new Map<PayMethod, number>();
  for (const r of rows) if (r.amount) grouped.set(r.method, (grouped.get(r.method) ?? 0) + r.amount);

  const rules = normalizeFees(fees);
  const installments = req.creditInstallments ?? 1;
  check(isInt(installments, 1, 12), 'Parcelamento inválido');
  const plan = installments > 1 ? rules.creditPlans?.find((p) => p.installments === installments) : undefined;
  check(installments === 1 || (plan && (grouped.get('credito') ?? 0) > 0), 'Parcelamento não configurado para este número de parcelas');

  const deferred = grouped.get('fiado') ?? 0;
  if (deferred) {
    check(req.fiado && typeof req.fiado.customerId === 'string' && req.fiado.customerId, 'Fiado exige cliente cadastrado');
    check(isDate(req.fiado.due), 'Informe o vencimento do fiado');
  }

  const feeRows: CheckoutResult['fees'] = [];
  const payments: CheckoutResult['payments'] = [];
  let feeTotal = 0;
  let passedFees = 0;
  for (const [method, base] of grouped) {
    const rule = method === 'credito' && plan ? plan : method === 'credito' || method === 'debito' ? rules[method] : null;
    const fee =
      req.applyFees === true && rule && base ? Number((BigInt(base) * BigInt(rule.bps) + 5000n) / 10000n) + rule.fixed : 0;
    check(isInt(fee) && fee <= base, 'Taxa maior que o valor pago no cartão');
    const passed = fee && rule?.passed ? fee : 0;
    if (fee && rule) feeRows.push({ method, base, amount: fee, passed: rule.passed });
    feeTotal += fee;
    passedFees += passed;
    payments.push({ method, amount: base + passed, base });
  }

  const cashDue = grouped.get('dinheiro') ?? 0;
  const cashReceived = req.cashReceived ?? cashDue;
  check(isInt(cashReceived) && cashReceived >= cashDue, 'Valor recebido em dinheiro não cobre a parcela em dinheiro');
  check(cashDue > 0 || cashReceived === 0, 'Troco só existe com pagamento em dinheiro');

  const finalTotal = total + passedFees;
  check(finalTotal <= MAX_CENTS, 'Total fora do limite');
  const credit = payments.find((p) => p.method === 'credito');
  const creditFee = feeRows.find((f) => f.method === 'credito');
  const cardPlan =
    credit && installments > 1
      ? {
          installments,
          gross: credit.amount,
          net: credit.amount - (creditFee?.amount ?? 0),
          fee: creditFee?.amount ?? 0,
          passed: !!creditFee?.passed,
        }
      : null;
  return {
    total: finalTotal,
    payments,
    fees: feeRows,
    feeTotal,
    passedFees,
    cashReceived,
    change: cashReceived - cashDue,
    deferred,
    fiado: deferred && req.fiado ? { ...req.fiado } : null,
    cardPlan,
  };
}

/** Quanto ainda falta pagar dado o que já foi lançado (para o diálogo de pagamento misto). */
export function remaining(total: number, rows: readonly PaymentRow[]): number {
  return total - sum(rows.map((r) => r.amount));
}

export interface Receivable { number: number; due: string; gross: number; net: number }

/**
 * Previsão contratual de recebimento de cartão (não é conciliação bancária).
 * Parcelado: uma parcela por mês a partir da data da venda.
 */
export function cardSchedule(
  method: 'credito' | 'debito',
  gross: number,
  net: number,
  saleDate: string,
  installments = 1,
  fees: Partial<FeeConfig> = DEFAULT_FEES,
): Receivable[] {
  const rules = normalizeFees(fees);
  if (method === 'debito' || installments === 1) {
    const days = method === 'debito' ? rules.debitDays! : rules.creditDays!;
    const d = new Date(saleDate + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return [{ number: 1, due: d.toISOString().slice(0, 10), gross, net }];
  }
  const weights = Array<number>(installments).fill(1);
  const g = allocateCents(weights, gross);
  const n = allocateCents(weights, net);
  return g.map((amount, i) => ({ number: i + 1, due: addMonths(saleDate, i + 1), gross: amount, net: n[i] }));
}
