/** Erro de regra de negócio: mensagem pronta para o operador. */
export class RuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuleError';
  }
}

export function check(cond: unknown, message: string): asserts cond {
  if (!cond) throw new RuleError(message);
}

/** Limite de valor por operação (R$ 1.000.000,00) para evitar overflow e erro de digitação. */
export const MAX_CENTS = 100_000_000;

export const isInt = (v: unknown, min = 0, max = MAX_CENTS): v is number =>
  Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;

export const sum = (a: readonly number[]) => a.reduce((n, v) => n + v, 0);

export const isText = (v: unknown, max = 120): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;

export const isDate = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

/** Data local (America/Sao_Paulo) no formato AAAA-MM-DD. */
export function localDate(now: number | Date, timeZone = 'America/Sao_Paulo'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(now),
  );
}

export function addDays(date: string, days: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Soma meses mantendo o dia, limitado ao último dia do mês (31/01 + 1 = 28 ou 29/02). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000);
}

/**
 * Rateio de `value` centavos proporcional aos pesos, sem perder centavo
 * (maior resto, empate pela ordem). Portado de POSPDV src/checkout-model.js.
 */
export function allocateCents(weights: readonly number[], value: number): number[] {
  check(weights.length > 0 && weights.every((w) => isInt(w)) && isInt(value), 'Rateio inválido');
  const total = sum(weights);
  if (!total) {
    check(!value, 'Não é possível ratear sem valor base');
    return weights.map(() => 0);
  }
  const den = BigInt(total);
  const parts = weights.map((w) => Number((BigInt(w) * BigInt(value)) / den));
  const order = weights
    .map((w, i) => ({ i, rem: (BigInt(w) * BigInt(value)) % den }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  let left = value - sum(parts);
  for (const v of order) {
    if (!left) break;
    parts[v.i]++;
    left--;
  }
  return parts;
}

/** Arredonda a fração amount * part / total para o centavo mais próximo, em inteiros. */
export function proportion(amount: number, part: number, total: number): number {
  if (!total) return 0;
  return Number((BigInt(amount) * BigInt(part) * 2n + BigInt(total)) / (BigInt(total) * 2n));
}

/** Gera um id aleatório (UUID v4) usando a Web Crypto disponível no navegador e no Node 22. */
export const newId = () => globalThis.crypto.randomUUID();
