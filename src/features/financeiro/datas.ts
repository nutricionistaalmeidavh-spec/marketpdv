/** Datas civis (AAAA-MM-DD) tratadas em UTC, sem fuso. O "hoje" da loja usa America/Sao_Paulo. */
export type CivilDate = string;

export function isCivil(v: unknown): v is CivilDate {
  return (
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v + 'T00:00:00Z')) &&
    new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v
  );
}

/** Soma meses mantendo o dia original, limitado ao fim do mês (31/01 + 1 = 28 ou 29/02). */
export function addMonths(date: CivilDate, months: number): CivilDate {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export function addDays(date: CivilDate, days: number): CivilDate {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}

export function storeDay(now: Date | number = Date.now(), timeZone = 'America/Sao_Paulo'): CivilDate {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(now));
}

export const monthOf = (d: CivilDate) => d.slice(0, 7);

export function formatDateBR(d: CivilDate): string {
  return d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
}
