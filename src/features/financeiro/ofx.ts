// Extrato OFX 1.x (SGML) e 2.x (XML), lido sem rede. Portado de POSPDV src/ofx.js e finance.ofxImport.
// Identidade de cada lançamento é o FITID: reimportar o mesmo extrato não duplica nada.
import { isCivil, type CivilDate } from './datas.ts';
import { balanceOf, settle, type Ctx, type FinanceState } from './contas.ts';
import { check, isText, RuleError } from './erros.ts';

export interface OfxTransaction {
  fitid: string;
  date: CivilDate;
  amount: number; // centavos, negativo = saída
  description: string;
}

export interface OfxStatement {
  bankId: string;
  accountId: string;
  currency: string;
  transactions: OfxTransaction[];
}

const MAX_SIZE = 2_000_000;
const MAX_ROWS = 5000;

export function parseOfx(raw: string): OfxStatement {
  if (typeof raw !== 'string' || !raw.length || raw.length > MAX_SIZE) throw new RuleError('Arquivo OFX inválido ou muito grande');
  const accounts = [...raw.matchAll(/<(?:BANKACCTFROM|CCACCTFROM)>/gi)];
  if (accounts.length > 1) throw new RuleError('Importe um extrato por conta');
  const blocks = [...raw.matchAll(/<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>)|(?=<\/BANKTRANLIST>))/gi)];
  if (!blocks.length || blocks.length > MAX_ROWS) throw new RuleError('Extrato sem transações ou acima do limite');
  const seen = new Set<string>();
  const transactions = blocks.map(([, b]) => {
    const fitid = tag(b, 'FITID');
    const stamp = tag(b, 'DTPOSTED').slice(0, 8);
    const date = stamp.slice(0, 4) + '-' + stamp.slice(4, 6) + '-' + stamp.slice(6, 8);
    const number = tag(b, 'TRNAMT').replace(',', '.');
    if (!fitid || fitid.length > 160 || seen.has(fitid) || !/^\d{8}$/.test(stamp) || !isCivil(date) || !/^[+-]?\d+(?:\.\d{1,2})?$/.test(number))
      throw new RuleError('Transação OFX inválida ou duplicada' + (fitid ? ' (FITID ' + fitid.slice(0, 40) + ')' : ''));
    const amount = Math.round(Number(number) * 100);
    if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 100_000_000) throw new RuleError('Valor OFX inválido');
    seen.add(fitid);
    const description = decode([tag(b, 'NAME'), tag(b, 'MEMO')].filter(Boolean).join(' ')).slice(0, 250);
    return { fitid, date, amount, description };
  });
  return {
    bankId: tag(raw, 'BANKID'),
    accountId: tag(raw, 'ACCTID'),
    currency: tag(raw, 'CURDEF') || 'BRL',
    transactions,
  };
}

function tag(s: string, key: string): string {
  return s.match(new RegExp('<' + key + '>\\s*([^<\\r\\n]+)', 'i'))?.[1].trim() ?? '';
}

function decode(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
}

// ---------- Contas bancárias e conciliação ----------

export interface BankAccount {
  id: string;
  name: string;
  opening: number;
  active: boolean;
}

// 'ignorado' = movimento real sem conta vinculada (tarifa, transferência entre contas): entra no saldo.
export type BankEntryStatus = 'pendente' | 'conciliado' | 'ignorado';

export interface BankEntry extends OfxTransaction {
  id: string;
  bankId: string;
  status: BankEntryStatus;
  importedAt: string;
  accountId?: string;
  note?: string;
}

export interface BankState extends FinanceState {
  banks: BankAccount[];
  bankEntries: BankEntry[];
}

export function saveBank(s: BankState, p: { id: string; name: string; opening: number; active?: boolean }): BankAccount {
  check(isText(p.id, 64) && isText(p.name, 80) && Number.isSafeInteger(p.opening), 'Conta bancária inválida');
  const old = s.banks.find((b) => b.id === p.id);
  check(!old || old.opening === p.opening, 'Saldo inicial não pode ser reescrito');
  const v = { id: p.id, name: p.name.trim(), opening: p.opening, active: p.active !== false };
  if (old) return Object.assign(old, v);
  s.banks.push(v);
  return v;
}

export function bankBalance(s: BankState, bankId: string): number {
  const b = s.banks.find((x) => x.id === bankId);
  check(b, 'Conta bancária não encontrada');
  return b.opening + s.bankEntries.filter((e) => e.bankId === bankId).reduce((n, e) => n + e.amount, 0);
}

export function importOfx(s: BankState, p: { bankId: string; raw: string }, ctx: Ctx) {
  const bank = s.banks.find((b) => b.id === p.bankId && b.active);
  check(bank, 'Conta bancária indisponível');
  const { transactions } = parseOfx(p.raw);
  const added: BankEntry[] = [];
  for (const t of transactions) {
    const old = s.bankEntries.find((e) => e.bankId === p.bankId && e.fitid === t.fitid);
    check(!old || (old.amount === t.amount && old.date === t.date), 'FITID ' + t.fitid + ' diverge do extrato já importado');
    if (!old) added.push({ ...t, id: ctx.id(), bankId: p.bankId, status: 'pendente', importedAt: ctx.now });
  }
  s.bankEntries.push(...added);
  return { imported: added.length, skipped: transactions.length - added.length };
}

/** Contas em aberto compatíveis com o lançamento (mesmo sentido, saldo suficiente), melhores primeiro. */
export function suggestMatches(s: BankState, entryId: string) {
  const e = s.bankEntries.find((x) => x.id === entryId);
  check(e, 'Lançamento não encontrado');
  const kind = e.amount > 0 ? 'receber' : 'pagar';
  const value = Math.abs(e.amount);
  const day = Date.parse(e.date);
  return s.accounts
    .filter((a) => a.kind === kind && !a.cancelled && balanceOf(a) >= value)
    .map((a) => ({
      account: a,
      exact: balanceOf(a) === value,
      days: Math.abs(Date.parse(a.due) - day) / 86400000,
    }))
    .sort((x, y) => Number(y.exact) - Number(x.exact) || x.days - y.days)
    .slice(0, 8);
}

/** Concilia um lançamento do extrato dando baixa (total ou parcial) na conta escolhida. */
export function reconcile(s: BankState, p: { entryId: string; accountId: string }, ctx: Ctx): BankEntry {
  const e = s.bankEntries.find((x) => x.id === p.entryId);
  check(e, 'Lançamento não encontrado');
  if (e.status === 'conciliado') {
    check(e.accountId === p.accountId, 'Lançamento já conciliado com outra conta');
    return e;
  }
  check(e.status === 'pendente', 'Lançamento indisponível');
  const a = s.accounts.find((x) => x.id === p.accountId);
  check(a && !a.cancelled && (a.kind === 'receber' ? e.amount > 0 : e.amount < 0), 'Conta incompatível com o lançamento');
  check(Math.abs(e.amount) <= balanceOf(a), 'Valor acima do saldo da conta');
  settle(s, { id: a.id, amount: Math.abs(e.amount), method: 'transferencia', settlementId: 'ofx:' + e.id, bankEntryId: e.id }, ctx);
  Object.assign(e, { status: 'conciliado' as const, accountId: a.id });
  return e;
}

export function ignoreEntry(s: BankState, p: { entryId: string; note: string }): BankEntry {
  const e = s.bankEntries.find((x) => x.id === p.entryId);
  check(e && e.status === 'pendente', 'Lançamento indisponível');
  check(isText(p.note, 250), 'Informe o motivo (tarifa, transferência entre contas...)');
  Object.assign(e, { status: 'ignorado' as const, note: p.note.trim() });
  return e;
}
