// Ponte entre o domínio financeiro (src/features/financeiro, puro e testado) e o SQLite.
// O comando carrega o estado, aplica a regra numa cópia e grava só o que mudou, dentro da
// transação do executor de comandos. Baixas e linhas de extrato só são inseridas.
import type { Db } from '../../db.ts';
import type { Account, RecurringRule, Settlement } from '../../../src/features/financeiro/contas.ts';
import type { BankAccount, BankEntry, BankState } from '../../../src/features/financeiro/ofx.ts';

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (v: string) => Date.parse(v);

type Row = Record<string, string | number | null>;

export function loadFinanceAccounts(db: Db): Account[] {
  const settlements = new Map<string, Settlement[]>();
  for (const r of db.prepare('SELECT * FROM fin_settlements ORDER BY at, id').all() as Row[]) {
    const list = settlements.get(r.account_id as string) ?? [];
    list.push({
      id: r.id as string,
      at: iso(r.at as number),
      amount: r.amount as number,
      method: r.method as Settlement['method'],
      ...(r.bank_entry_id ? { bankEntryId: r.bank_entry_id as string } : {}),
    });
    settlements.set(r.account_id as string, list);
  }
  const accounts: Account[] = (db.prepare('SELECT * FROM fin_accounts ORDER BY due, created_at, id').all() as Row[]).map((r) => ({
    id: r.id as string,
    kind: r.kind as Account['kind'],
    category: r.category as Account['category'],
    name: r.name as string,
    party: r.party as string,
    costCenter: r.cost_center as string,
    amount: r.amount as number,
    due: r.due as string,
    competence: r.competence as string,
    createdAt: iso(r.created_at as number),
    settlements: settlements.get(r.id as string) ?? [],
    cancelled: r.cancelled === 1,
    ...(r.cancel_reason ? { cancelReason: r.cancel_reason as string } : {}),
    ...(r.request_id ? { requestId: r.request_id as string } : {}),
    ...(r.installment ? { installment: { index: r.installment as number, of: r.installments as number } } : {}),
    ...(r.rule_id ? { ruleId: r.rule_id as string } : {}),
    ...(r.rule_occurrence ? { ruleOccurrence: r.rule_occurrence as string } : {}),
    ...(r.interest_of ? { interestOf: r.interest_of as string } : {}),
  }));
  return accounts;
}

export function loadFinance(db: Db): BankState {
  const accounts=loadFinanceAccounts(db);
  const rules: RecurringRule[] = (db.prepare('SELECT * FROM fin_rules ORDER BY name').all() as Row[]).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    kind: r.kind as RecurringRule['kind'],
    category: r.category as RecurringRule['category'],
    party: r.party as string,
    amount: r.amount as number,
    start: r.start as string,
    competence: r.competence as string,
    costCenter: r.cost_center as string,
    active: r.active === 1,
    nextIndex: r.next_index as number,
  }));
  const banks: BankAccount[] = (db.prepare('SELECT * FROM fin_banks ORDER BY name').all() as Row[]).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    opening: r.opening as number,
    active: r.active === 1,
  }));
  const bankEntries: BankEntry[] = (db.prepare('SELECT * FROM fin_bank_entries ORDER BY date, id').all() as Row[]).map((r) => ({
    id: r.id as string,
    bankId: r.bank_id as string,
    fitid: r.fitid as string,
    date: r.date as string,
    amount: r.amount as number,
    description: r.description as string,
    status: r.status as BankEntry['status'],
    importedAt: iso(r.imported_at as number),
    ...(r.account_id ? { accountId: r.account_id as string } : {}),
    ...(r.note ? { note: r.note as string } : {}),
  }));
  return { accounts, rules, banks, bankEntries };
}

/** Grava a diferença entre `before` e `after`. */
export function persistFinance(db: Db, before: BankState, after: BankState, userId: string | null): void {
  const oldRules = new Map(before.rules.map((r) => [r.id, r]));
  for (const r of after.rules) {
    const o = oldRules.get(r.id);
    if (!o)
      db.prepare(
        'INSERT INTO fin_rules(id,name,kind,category,party,amount,start,competence,cost_center,active,next_index) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      ).run(r.id, r.name, r.kind, r.category, r.party, r.amount, r.start, r.competence, r.costCenter, r.active ? 1 : 0, r.nextIndex);
    else if (JSON.stringify(o) !== JSON.stringify(r))
      db.prepare('UPDATE fin_rules SET name=?, party=?, amount=?, cost_center=?, active=?, next_index=? WHERE id=?').run(
        r.name, r.party, r.amount, r.costCenter, r.active ? 1 : 0, r.nextIndex, r.id,
      );
  }

  const oldBanks = new Map(before.banks.map((b) => [b.id, b]));
  for (const b of after.banks) {
    const o = oldBanks.get(b.id);
    if (!o) db.prepare('INSERT INTO fin_banks(id,name,opening,active) VALUES(?,?,?,?)').run(b.id, b.name, b.opening, b.active ? 1 : 0);
    else if (o.name !== b.name || o.active !== b.active) db.prepare('UPDATE fin_banks SET name=?, active=? WHERE id=?').run(b.name, b.active ? 1 : 0, b.id);
  }

  const oldAccounts = new Map(before.accounts.map((a) => [a.id, a]));
  // Contas novas primeiro (juros referenciam a conta original, que já existe).
  for (const a of after.accounts) {
    const o = oldAccounts.get(a.id);
    if (!o) {
      db.prepare(
        `INSERT INTO fin_accounts(id,kind,category,name,party,cost_center,amount,due,competence,created_at,created_by,cancelled,cancel_reason,
           request_id,installment,installments,rule_id,rule_occurrence,interest_of) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        a.id, a.kind, a.category, a.name, a.party, a.costCenter, a.amount, a.due, a.competence, ms(a.createdAt), userId,
        a.cancelled ? 1 : 0, a.cancelReason ?? null, a.requestId ?? null, a.installment?.index ?? null, a.installment?.of ?? null,
        a.ruleId ?? null, a.ruleOccurrence ?? null, a.interestOf ?? null,
      );
    } else if (o.amount !== a.amount || o.due !== a.due || o.cancelled !== a.cancelled) {
      db.prepare('UPDATE fin_accounts SET amount=?, due=?, cancelled=?, cancel_reason=? WHERE id=?').run(
        a.amount, a.due, a.cancelled ? 1 : 0, a.cancelReason ?? null, a.id,
      );
    }
  }

  const oldEntries = new Map(before.bankEntries.map((e) => [e.id, e]));
  for (const e of after.bankEntries) {
    const o = oldEntries.get(e.id);
    if (!o)
      db.prepare(
        'INSERT INTO fin_bank_entries(id,bank_id,fitid,date,amount,description,status,account_id,note,imported_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      ).run(e.id, e.bankId, e.fitid, e.date, e.amount, e.description, e.status, e.accountId ?? null, e.note ?? null, ms(e.importedAt));
    else if (o.status !== e.status || o.accountId !== e.accountId || o.note !== e.note)
      db.prepare('UPDATE fin_bank_entries SET status=?, account_id=?, note=? WHERE id=?').run(e.status, e.accountId ?? null, e.note ?? null, e.id);
  }

  // Baixas por último: dependem da conta e da linha do extrato.
  const oldSettlements = new Set(before.accounts.flatMap((a) => a.settlements.map((s) => s.id)));
  for (const a of after.accounts)
    for (const s of a.settlements)
      if (!oldSettlements.has(s.id))
        db.prepare('INSERT INTO fin_settlements(id,account_id,amount,method,at,user_id,bank_entry_id) VALUES(?,?,?,?,?,?,?)').run(
          s.id, a.id, s.amount, s.method, ms(s.at), userId, s.bankEntryId ?? null,
        );
}

/** Aplica uma regra do domínio e grava a diferença. Devolve o resultado da regra. */
export function applyFinance<R>(db: Db, userId: string | null, fn: (s: BankState) => R): R {
  const before = loadFinance(db);
  const after = structuredClone(before);
  const result = fn(after);
  persistFinance(db, before, after, userId);
  return result;
}
