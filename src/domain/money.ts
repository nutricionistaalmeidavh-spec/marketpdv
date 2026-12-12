/** Valores monetários sempre em centavos (inteiros). */
export type Cents = number;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBRL(cents: Cents): string {
  // Intl usa espaço não separável entre "R$" e o valor; normalizamos para espaço comum.
  return brl.format(cents / 100).replace(/ /g, ' ');
}

/** Converte texto digitado ("12,50", "R$ 3", "1.234,5") em centavos. Retorna null se inválido. */
export function parseBRL(text: string): Cents | null {
  const clean = text.trim().replace(/^R\$\s*/, '');
  if (clean === '') return 0;
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{0,2})?$/.test(clean)) return null;
  const [whole, decimal = ''] = clean.replace(/\./g, '').split(',');
  const cents = BigInt(whole) * 100n + BigInt(decimal.padEnd(2, '0'));
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}
