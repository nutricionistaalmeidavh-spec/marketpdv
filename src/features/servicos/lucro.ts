import { check, isInt, isText } from '../shared/rules.ts';
import type { Coverage } from './ordens.ts';

/** Percentuais em centésimos (1000 = 10%). */
export interface Technician { id: string; name: string; serviceBps: number; partsBps: number; active: boolean }
export interface TechnicianPay { id: string; name: string; service: number; parts: number; amount: number; entries: { number: number; customer: string; date: string; reversal: boolean; amount: number }[] }
export interface OrderProfit { value: number; parts: number; labor: number; commission: number; profit: number; /** Alguma peça sem custo: o lucro mostrado é maior do que o real. */ missingCost: boolean; estimated: boolean }
export interface OrderProfitRow extends OrderProfit { id: string; number: number; customer: string; technician: string; coverage: Coverage; date: string }

export function validateTechnician(v: unknown): Omit<Technician, 'id'> & { id: string | null } {
  const d = (v ?? {}) as Record<string, unknown>, name = typeof d.name === 'string' ? d.name.trim() : '';
  check(d.id == null || isText(d.id, 64), 'Técnico inválido');
  check(isText(name, 80), 'Informe o nome do técnico');
  check(isInt(d.serviceBps, 0, 10_000) && isInt(d.partsBps, 0, 10_000), 'A comissão deve ficar entre 0% e 100%');
  return { id: (d.id as string | null | undefined) ?? null, name, serviceBps: d.serviceBps, partsBps: d.partsBps, active: d.active !== false };
}
export const marginOf = (p: Pick<OrderProfit, 'value' | 'profit'>) => (p.value > 0 ? Math.round((p.profit / p.value) * 100) : null);
