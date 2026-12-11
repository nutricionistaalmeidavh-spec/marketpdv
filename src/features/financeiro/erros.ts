/** Erro de regra de negócio: mensagem pronta para o usuário, nunca detalhes internos. */
export class RuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuleError';
  }
}

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new RuleError(message);
}

export const MAX_CENTS = 100_000_000; // R$ 1.000.000,00 por lançamento
export const isCents = (v: unknown, min = 1): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= MAX_CENTS;
export const isText = (v: unknown, max = 120): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;

/** Divide `total` em partes proporcionais aos pesos, sem perder centavo (resto vai para as primeiras). */
export function allocateCents(weights: number[], total: number): number[] {
  const sum = weights.reduce((n, w) => n + w, 0);
  if (!sum) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((n, v) => n + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k][1]]++;
  return out;
}
