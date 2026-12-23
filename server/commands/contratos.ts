import { registerCommand } from '../commands.ts';
import { nextNumber } from '../db.ts';
import { check, ruleError } from '../errors.ts';
import { addMonths, localDate, RuleError } from '../../src/features/shared/rules.ts';
import { validateContract, type ContractStatus } from '../../src/features/servicos/ordens.ts';
import { getContract, runContracts } from '../modules/servicos/contratos.ts';

registerCommand({
  action: 'contract.save',
  permission: 'finance',
  parse: (v) => { try { return validateContract(v); } catch (e) { if (e instanceof RuleError) throw ruleError(e.message); throw e; } },
  run: ({ db, user, now }, d) => {
    const old = getContract(db, d.id), today = localDate(now);
    check(old?.status !== 'encerrado', 'Contrato encerrado não pode ser alterado. Crie outro');
    // Mês já cobrado não volta: a nova regra vale do próximo em diante.
    const charge = old ? old.nextCharge : d.firstMonth, visit = d.visitMonths ? (old && old.visitMonths === d.visitMonths && old.nextVisit && d.nextVisit === old.nextVisit ? old.nextVisit : d.nextVisit) : null;
    check(old || charge >= addMonths(today, -1).slice(0, 7), 'O primeiro mês de cobrança já passou');
    check(!visit || visit >= today || visit === old?.nextVisit, 'A próxima visita precisa ser de hoje em diante');
    db.prepare(`INSERT INTO service_contracts(id,number,customer,phone,address,description,technician,field_type,amount,due_day,next_charge,visit_months,next_visit,status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'ativo',?,?,?)
      ON CONFLICT(id) DO UPDATE SET customer=excluded.customer,phone=excluded.phone,address=excluded.address,description=excluded.description,technician=excluded.technician,field_type=excluded.field_type,amount=excluded.amount,due_day=excluded.due_day,visit_months=excluded.visit_months,next_visit=excluded.next_visit,updated_at=excluded.updated_at`)
      .run(d.id, old?.number ?? nextNumber(db, 'service_contract'), d.customer, d.phone, d.address, d.description, d.technician, d.fieldType, d.amount, d.dueDay, charge, d.visitMonths, visit, user.id, now, now);
    return { ...getContract(db, d.id)!, ...runContracts(db, now) };
  },
  entity: (_d, r) => 'contrato:' + r.number,
  auditDetail: (d) => ({ cliente: d.customer, valor: d.amount, vencimento: d.dueDay, visitas: d.visitMonths }),
});
registerCommand({
  action: 'contract.status',
  permission: 'finance',
  parse: (v) => { const d = (v ?? {}) as Record<string, unknown>; check(typeof d.id === 'string' && ['ativo', 'pausado', 'encerrado'].includes(d.status as string), 'Situação inválida'); return { id: d.id, status: d.status as ContractStatus }; },
  run: ({ db, now }, d) => {
    const c = getContract(db, d.id), today = localDate(now);
    check(c, 'Contrato não encontrado');
    check(c.status !== 'encerrado', 'Contrato encerrado não volta. Crie outro');
    let { nextCharge, nextVisit } = c;
    // Tempo parado não é cobrado nem visitado depois.
    if (d.status === 'ativo' && c.status === 'pausado') { if (nextCharge < today.slice(0, 7)) nextCharge = today.slice(0, 7); while (nextVisit && c.visitMonths && nextVisit < today) nextVisit = addMonths(nextVisit, c.visitMonths); }
    db.prepare('UPDATE service_contracts SET status = ?, next_charge = ?, next_visit = ?, updated_at = ? WHERE id = ?').run(d.status, nextCharge, nextVisit, now, d.id);
    if (d.status === 'ativo') runContracts(db, now);
    return { number: c.number };
  },
  entity: (_d, r) => 'contrato:' + r.number,
  auditDetail: (d) => ({ situacao: d.status }),
});
