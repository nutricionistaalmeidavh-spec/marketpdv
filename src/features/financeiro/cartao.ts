// Previsão de recebimentos de cartão (contratual, não substitui a conciliação). Portado de POSPDV server/card-forecast.js.
import { addDays, addMonths, type CivilDate } from './datas.ts';
import { allocateCents } from './erros.ts';
import type { SaleRecord } from '../relatorios/tipos.ts';

export interface CardTerms {
  /** Dias para o débito cair (D+1 é o padrão de mercado). */
  debitDays: number;
  /** Crédito à vista e cada parcela caem a cada 30 dias (mensal). */
  creditMonthly: boolean;
}

export const DEFAULT_TERMS: CardTerms = { debitDays: 1, creditMonthly: true };

export interface CardReceivable {
  saleNumber: number;
  method: 'debito' | 'credito';
  installment: number;
  of: number;
  due: CivilDate;
  gross: number;
  net: number;
}

export function cardSchedule(sale: SaleRecord, day: CivilDate, terms: CardTerms = DEFAULT_TERMS): CardReceivable[] {
  if (sale.status !== 'concluida') return [];
  const out: CardReceivable[] = [];
  const refunded={...sale.refundedPayments};
  for (const p of sale.payments) {
    if (p.method !== 'debito' && p.method !== 'credito') continue;
    const off=Math.min(p.amount,Math.max(0,refunded[p.method]??0));refunded[p.method]=(refunded[p.method]??0)-off;
    const amount=p.amount-off;if(!amount)continue;
    const net = Math.max(0,amount - (p.fee ?? 0));
    if (p.method === 'debito') {
      out.push({ saleNumber: sale.number, method: 'debito', installment: 1, of: 1, due: addDays(day, p.firstDueDays??terms.debitDays), gross: amount, net });
      continue;
    }
    const n = Math.max(1, Math.min(12, p.installments ?? 1));
    const gross = allocateCents(Array(n).fill(1), amount);
    const nets = allocateCents(Array(n).fill(1), net);
    for (let i = 0; i < n; i++)
      out.push({
        saleNumber: sale.number,
        method: 'credito',
        installment: i + 1,
        of: n,
        due: p.firstDueDays!==undefined?addMonths(addDays(day,p.firstDueDays),i):terms.creditMonthly ? addMonths(day, i + 1) : addDays(day, 30 * (i + 1)),
        gross: gross[i],
        net: nets[i],
      });
  }
  return out;
}

/** Agenda consolidada por data de recebimento a partir de `from`. */
export function cardForecast(sales: SaleRecord[], from: CivilDate, dayOf: (iso: string) => CivilDate, terms = DEFAULT_TERMS) {
  const rows = sales.flatMap((s) => cardSchedule(s, dayOf(s.at), terms)).filter((r) => r.due >= from);
  const byDay = new Map<CivilDate, { gross: number; net: number; count: number }>();
  for (const r of rows) {
    const d = byDay.get(r.due) ?? { gross: 0, net: 0, count: 0 };
    d.gross += r.gross;
    d.net += r.net;
    d.count++;
    byDay.set(r.due, d);
  }
  return {
    rows: rows.sort((a, b) => a.due.localeCompare(b.due) || a.saleNumber - b.saleNumber || a.installment - b.installment),
    days: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v })),
    totalNet: rows.reduce((n, r) => n + r.net, 0),
  };
}
