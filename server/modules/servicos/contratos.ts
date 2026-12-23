// Contrato mensal de manutenção: lança a cobrança no financeiro e marca a visita como OS.
import { randomUUID } from 'node:crypto';
import { nextNumber, type Db } from '../../db.ts';
import { audit } from '../../audit.ts';
import { applyFinance } from '../financeiro/repo.ts';
import { createAccount } from '../../../src/features/financeiro/contas.ts';
import { addDays, addMonths, localDate } from '../../../src/features/shared/rules.ts';
import type { Contract } from '../../../src/features/servicos/ordens.ts';

type Row = Record<string, any>;
/** Com quantos dias de antecedência a cobrança e a visita aparecem. */
const CHARGE_AHEAD = 30, VISIT_AHEAD = 14;
const toContract = (r: Row): Contract => ({ id: r.id, number: r.number, customer: r.customer, phone: r.phone, address: r.address, description: r.description, technician: r.technician, fieldType: r.field_type, amount: r.amount, dueDay: r.due_day, nextCharge: r.next_charge, visitMonths: r.visit_months, nextVisit: r.next_visit, status: r.status });
export const listContracts = (db: Db): Contract[] => (db.prepare("SELECT * FROM service_contracts ORDER BY status = 'encerrado', customer COLLATE NOCASE").all() as Row[]).map(toContract);
export function getContract(db: Db, id: string): Contract | null { const r = db.prepare('SELECT * FROM service_contracts WHERE id = ?').get(id) as Row | undefined; return r ? toContract(r) : null; }
export const dueOf = (month: string, day: number) => `${month}-${String(day).padStart(2, '0')}`;
export const nextMonth = (month: string) => addMonths(month + '-01', 1).slice(0, 7);

/** Lança o que chegou a hora. Rodar de novo não repete: cada mês e cada visita têm identificador próprio. Chame dentro de uma transação. */
export function runContracts(db: Db, now: number): { charges: number; visits: number } {
  const today = localDate(now), out = { charges: 0, visits: 0 }, pending: { c: Row; month: string }[] = [];
  const active = db.prepare("SELECT * FROM service_contracts WHERE status = 'ativo' AND (next_charge || '-01' <= ? OR next_visit <= ?)").all(addDays(today, CHARGE_AHEAD), addDays(today, VISIT_AHEAD)) as Row[];
  for (const c of active) {
    let month = c.next_charge as string;
    for (let n = 0; n < 24 && dueOf(month, c.due_day) <= addDays(today, CHARGE_AHEAD); n++, month = nextMonth(month)) if (c.amount > 0) pending.push({ c, month });
    let visit = c.next_visit as string | null;
    for (let n = 0; n < 24 && visit && c.visit_months && visit <= addDays(today, VISIT_AHEAD); n++, visit = addMonths(visit, c.visit_months)) {
      const id = `contrato-${c.id}-${visit}`.slice(0, 64);
      if (db.prepare('SELECT 1 FROM service_orders WHERE id = ?').get(id)) continue;
      const number = nextNumber(db, 'service_order');
      db.prepare(`INSERT INTO service_orders(id,number,kind,status,customer,phone,address,technician,description,scheduled_at,field_type,coverage,coverage_ref,auth_at,auth_by,auth_how,auth_total,created_by,created_at,updated_at)
        VALUES(?,?,'campo','autorizada',?,?,?,?,?,?,?,'contrato',?,?,?,'contrato',0,?,?,?)`).run(id, number, c.customer, c.phone, c.address, c.technician, `Visita do contrato ${c.number}: ${c.description}`.slice(0, 1000), Date.parse(`${visit}T09:00:00-03:00`), c.field_type, c.id, now, `Contrato ${c.number}`, c.created_by, now, now);
      audit(db, { at: now, action: 'contract.visit', userName: 'Sistema', entity: 'os:' + number, detail: { contrato: c.number, data: visit } });
      out.visits++;
    }
    if (month !== c.next_charge || visit !== c.next_visit) db.prepare('UPDATE service_contracts SET next_charge = ?, next_visit = ? WHERE id = ?').run(month, visit, c.id);
  }
  if (pending.length) applyFinance(db, null, (s) => {
    for (const { c, month } of pending) {
      const due = dueOf(month, c.due_day), requestId = `contrato:${c.id}:${month}`.slice(0, 64);
      // Já lançado, mesmo que alguém tenha cancelado ou mudado o valor: não lança de novo.
      if (s.accounts.some((a) => a.requestId === requestId)) continue;
      createAccount(s, { kind: 'receber', category: 'outras_receitas', name: `Contrato ${c.number}, ${month.split('-').reverse().join('/')}`, party: c.customer, amount: c.amount, due, requestId }, { now: new Date(now).toISOString(), id: randomUUID });
      out.charges++;
    }
  });
  return out;
}
