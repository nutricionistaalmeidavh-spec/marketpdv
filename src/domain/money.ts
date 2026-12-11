/** Valores monetários sempre em centavos (inteiros). */
export type Cents = number;

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBRL(cents: Cents): string {
  // Intl usa espaço não separável entre "R$" e o valor; normalizamos para espaço comum.
  return brl.format(cents / 100).replace(/ /g, ' ');
}

/** Converte texto digitado ("12,50", "R$ 3", "1.234,5") em centavos. Retorna null se inválido. */
export function parseBRL(text: string): Cents | null {
  const clean = text.replace(/R\$|\s/g, '').replace(/\./g, '').replace(',', '.');
  if (clean === '') return 0;
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
