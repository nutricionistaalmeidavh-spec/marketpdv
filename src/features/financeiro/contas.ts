// Contas a pagar e a receber. Portado de POSPDV server/finance.js, finance-advanced.js e src/finance-board.js.
// Regras: valores em centavos; liquidação parcial nunca passa do saldo; conta liquidada não é cancelada;
// reenvio com o mesmo requestId é idempotente e precisa bater com o original.
import { addMonths, isCivil, monthOf, type CivilDate } from './datas.ts';
import { check, isCents, isText } from './erros.ts';

export type AccountKind = 'pagar' | 'receber';
export type PayableCategory = 'operacional' | 'mercadoria' | 'investimento' | 'impostos' | 'outros';
export type ReceivableCategory = 'fiado' | 'cartao' | 'credito_fornecedor' | 'outras_receitas' | 'outros';
export type AccountCategory = PayableCategory | ReceivableCategory;
export type SettleMethod = 'dinheiro' | 'pix' | 'cartao' | 'boleto' | 'transferencia' | 'outro';

export const CATEGORIES: Record<AccountKind, { id: AccountCategory; label: string }[]> = {
  pagar: [
    { id: 'operacional', label: 'Despesa operacional' },
    { id: 'mercadoria', label: 'Compra de mercadoria' },
    { id: 'impostos', label: 'Impostos e taxas' },
    { id: 'investimento', label: 'Investimento' },
    { id: 'outros', label: 'Outros' },
  ],
  receber: [
    { id: 'fiado', label: 'Fiado de cliente' },
    { id: 'cartao', label: 'Recebível de cartão' },
    {id:'credito_fornecedor',label:'Crédito de devolução ao fornecedor'},
    { id: 'outras_receitas', label: 'Outras receitas' },
    { id: 'outros', label: 'Outros' },
  ],
};

export const SETTLE_METHODS: { id: SettleMethod; label: string }[] = [
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'pix', label: 'Pix' },
  { id: 'cartao', label: 'Cartão' },
  { id: 'boleto', label: 'Boleto' },
  { id: 'transferencia', label: 'Transferência' },
  { id: 'outro', label: 'Outro' },
];

export interface Settlement {
  id: string;
  at: string; // ISO
  amount: number;
  method: SettleMethod;
  bankEntryId?: string;
}

export interface Account {
  id: string;
  kind: AccountKind;
  category: AccountCategory;
  name: string;
  party: string; // fornecedor ou cliente
  costCenter: string;
  amount: number;
  due: CivilDate;
  competence: CivilDate;
  createdAt: string;
  settlements: Settlement[];
  cancelled: boolean;
  cancelReason?: string;
  requestId?: string;
  installment?: { index: number; of: number };
  ruleId?: string;
  ruleOccurrence?: string;
  interestOf?: string;
}

export interface RecurringRule {
  id: string;
  name: string;
  kind: AccountKind;
  category: AccountCategory;
  party: string;
  amount: number;
  start: CivilDate;
  competence: CivilDate;
  costCenter: string;
  active: boolean;
  nextIndex: number;
}

export interface FinanceState {
  accounts: Account[];
  rules: RecurringRule[];
}

export interface Ctx {
  now: string; // ISO do momento do comando
  id: () => string;
}

export const emptyFinance = (): FinanceState => ({ accounts: [], rules: [] });

const validCategory = (kind: unknown, category: unknown) =>
  (kind === 'pagar' || kind === 'receber') && CATEGORIES[kind].some((c) => c.id === category);

export const paidOf = (a: Account) => a.settlements.reduce((n, s) => n + s.amount, 0);
export const balanceOf = (a: Account) => (a.cancelled ? 0 : a.amount - paidOf(a));

export interface CreateInput {
  kind: AccountKind;
  category: AccountCategory;
  name: string;
  party?: string;
  costCenter?: string;
  amount: number;
  due: CivilDate;
  competence?: CivilDate;
  /** Parcelas mensais iguais (1 a 60). Com mais de uma, requestId é obrigatório. */
  installments?: number;
  /** Divide o valor total entre as parcelas em vez de repetir o valor. */
  splitTotal?: boolean;
  requestId?: string;
}

export function createAccount(s: FinanceState, p: CreateInput, ctx: Ctx): Account[] {
  check(validCategory(p.kind, p.category), 'Categoria inválida');
  check(isText(p.name) && isCents(p.amount) && isCivil(p.due), 'Preencha descrição, valor e vencimento');
  const competence = p.competence ?? p.due;
  check(isCivil(competence), 'Competência inválida');
  check(p.party == null || (typeof p.party === 'string' && p.party.length <= 120), 'Fornecedor/cliente inválido');
  check(p.costCenter == null || (typeof p.costCenter === 'string' && p.costCenter.length <= 80), 'Centro de custo inválido');
  const n = p.installments ?? 1;
  check(Number.isInteger(n) && n >= 1 && n <= 60, 'Parcelas: de 1 a 60');
  check(n === 1 || isText(p.requestId, 64), 'Identificador obrigatório para parcelamento');
  if (p.splitTotal) check(p.amount >= n, 'Valor menor que o número de parcelas');

  const amounts = p.splitTotal ? splitEven(p.amount, n) : Array(n).fill(p.amount);
  const base = {
    kind: p.kind,
    category: p.category,
    name: p.name.trim(),
    party: p.party?.trim() ?? '',
    costCenter: p.costCenter?.trim() ?? '',
    createdAt: ctx.now,
    cancelled: false,
  };
  const planned = amounts.map((amount, i) => ({
    ...base,
    settlements: [] as Settlement[], // um array por parcela
    amount,
    due: addMonths(p.due, i),
    competence: addMonths(competence, i),
    ...(n > 1 ? { installment: { index: i + 1, of: n } } : {}),
  }));

  if (p.requestId) {
    const previous = s.accounts.filter((a) => a.requestId === p.requestId);
    if (previous.length) {
      const same =
        previous.length === n &&
        previous.every(
          (a, i) =>
            a.kind === base.kind &&
            a.category === base.category &&
            a.name === base.name &&
            a.amount === planned[i].amount &&
            a.due === planned[i].due,
        );
      check(same, 'Reenvio divergente do lançamento original');
      return previous;
    }
  }
  const created: Account[] = planned.map((a) => ({ ...a, id: ctx.id(), ...(p.requestId ? { requestId: p.requestId } : {}) }));
  s.accounts.push(...created);
  return created;
}

function splitEven(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => base + (i < total - base * n ? 1 : 0));
}

function find(s: FinanceState, id: string): Account {
  const a = s.accounts.find((x) => x.id === id);
  check(a, 'Conta não encontrada');
  return a;
}

export interface SettleInput {
  id: string;
  amount: number;
  method: SettleMethod;
  settlementId?: string; // idempotência
  bankEntryId?: string;
}

/** Baixa total ou parcial. Nunca acima do saldo. */
export function settle(s: FinanceState, p: SettleInput, ctx: Ctx): Account {
  const a = find(s, p.id);
  if (p.settlementId) {
    const old = a.settlements.find((x) => x.id === p.settlementId);
    if (old) {
      check(old.amount === p.amount && old.method === p.method, 'Reenvio divergente da baixa');
      return a;
    }
  }
  check(!a.cancelled, 'Conta cancelada');
  check(SETTLE_METHODS.some((m) => m.id === p.method), 'Forma de pagamento inválida');
  check(isCents(p.amount) && p.amount <= balanceOf(a), 'Valor da baixa inválido ou acima do saldo');
  a.settlements.push({
    id: p.settlementId ?? ctx.id(),
    at: ctx.now,
    amount: p.amount,
    method: p.method,
    ...(p.bankEntryId ? { bankEntryId: p.bankEntryId } : {}),
  });
  return a;
}

export function cancelAccount(s: FinanceState, p: { id: string; reason: string }): Account {
  const a = find(s, p.id);
  if (a.cancelled) return a;
  check(!a.settlements.length, 'Conta com baixa não pode ser cancelada; estorne pelo caixa');
  check(isText(p.reason, 500), 'Informe o motivo do cancelamento');
  a.cancelled = true;
  a.cancelReason = p.reason.trim();
  return a;
}

/** Ajusta valor e vencimento de uma parcela ainda sem baixa, dentro do mesmo mês. */
export function editInstallment(s: FinanceState, p: { id: string; amount: number; due: CivilDate }): Account {
  const a = find(s, p.id);
  check(!a.cancelled && !a.settlements.length, 'Somente contas abertas e sem baixa podem ser editadas');
  check(isCents(p.amount) && isCivil(p.due), 'Valor ou vencimento inválido');
  check(monthOf(p.due) === monthOf(a.due), 'O vencimento deve permanecer no mês original');
  a.amount = p.amount;
  a.due = p.due;
  return a;
}

/** Juros/multa viram uma conta nova vinculada, preservando a original. */
export function addInterest(
  s: FinanceState,
  p: { id: string; amount: number; reason: string; requestId: string },
  ctx: Ctx,
): Account {
  const a = find(s, p.id);
  check(!a.cancelled && isCents(p.amount) && isText(p.reason, 250) && isText(p.requestId, 64), 'Acréscimo inválido');
  const [entry] = createAccount(
    s,
    {
      kind: a.kind,
      category: a.kind === 'pagar' ? 'operacional' : 'outras_receitas',
      name: ('Juros/multa: ' + a.name).slice(0, 120),
      party: a.party,
      costCenter: a.costCenter,
      amount: p.amount,
      due: a.due,
      competence: a.competence,
      requestId: p.requestId,
    },
    ctx,
  );
  entry.interestOf = a.id;
  return entry;
}

// ---------- Recorrências ----------

export function saveRule(s: FinanceState, p: Omit<RecurringRule, 'active' | 'nextIndex'>): RecurringRule {
  check(isText(p.id, 64) && isText(p.name) && isCents(p.amount) && isCivil(p.start) && isCivil(p.competence), 'Regra inválida');
  check(validCategory(p.kind, p.category), 'Categoria inválida');
  const old = s.rules.find((r) => r.id === p.id);
  if (old) {
    check(old.start === p.start && old.kind === p.kind && old.category === p.category, 'Preserve início e categoria; crie outra regra');
    Object.assign(old, { name: p.name.trim(), amount: p.amount, party: p.party.trim(), costCenter: p.costCenter.trim() });
    return old;
  }
  const rule: RecurringRule = { ...p, name: p.name.trim(), party: p.party.trim(), costCenter: p.costCenter.trim(), active: true, nextIndex: 0 };
  s.rules.push(rule);
  return rule;
}

export function setRuleActive(s: FinanceState, id: string, active: boolean): RecurringRule {
  const r = s.rules.find((x) => x.id === id);
  check(r, 'Regra não encontrada');
  r.active = active;
  return r;
}

/** Gera as ocorrências até `until` (no máximo 12 meses à frente de hoje). Idempotente por regra+índice. */
export function generateRecurrences(s: FinanceState, until: CivilDate, today: CivilDate, ctx: Ctx): number {
  check(isCivil(until) && until <= addMonths(today, 12), 'Limite de geração inválido (até 12 meses)');
  let generated = 0;
  for (const r of s.rules) {
    if (!r.active) continue;
    for (let guard = 0; addMonths(r.start, r.nextIndex) <= until && guard < 1200; guard++) {
      const key = r.id + ':' + r.nextIndex;
      if (!s.accounts.some((a) => a.ruleOccurrence === key)) {
        const [a] = createAccount(
          s,
          {
            kind: r.kind,
            category: r.category,
            name: r.name,
            party: r.party,
            costCenter: r.costCenter,
            amount: r.amount,
            due: addMonths(r.start, r.nextIndex),
            competence: addMonths(r.competence, r.nextIndex),
          },
          ctx,
        );
        a.ruleId = r.id;
        a.ruleOccurrence = key;
        generated++;
      }
      r.nextIndex++;
    }
  }
  return generated;
}

// ---------- Quadro (kanban) e previsão ----------

export type AccountStatus = 'vencida' | 'a_vencer' | 'parcial' | 'liquidada' | 'cancelada';

export const STATUS_LABEL: Record<AccountStatus, string> = {
  vencida: 'Vencidas',
  a_vencer: 'A vencer',
  parcial: 'Parciais',
  liquidada: 'Liquidadas',
  cancelada: 'Canceladas',
};

export function statusOf(a: Account, today: CivilDate): AccountStatus {
  if (a.cancelled) return 'cancelada';
  if (balanceOf(a) === 0) return 'liquidada';
  if (a.settlements.length) return 'parcial';
  return a.due < today ? 'vencida' : 'a_vencer';
}

export interface AccountFilter {
  kind?: AccountKind;
  status?: AccountStatus;
  from?: CivilDate;
  to?: CivilDate;
  q?: string;
}

export function filterAccounts(accounts: Account[], f: AccountFilter, today: CivilDate): Account[] {
  const q = f.q?.trim().toLocaleLowerCase('pt-BR') ?? '';
  return accounts.filter(
    (a) =>
      (!f.kind || a.kind === f.kind) &&
      (!f.status || statusOf(a, today) === f.status) &&
      (!f.from || a.due >= f.from) &&
      (!f.to || a.due <= f.to) &&
      (!q || [a.name, a.party, a.costCenter].some((t) => t.toLocaleLowerCase('pt-BR').includes(q))),
  );
}

export function board(accounts: Account[], today: CivilDate): Record<AccountStatus, Account[]> {
  const out: Record<AccountStatus, Account[]> = { vencida: [], a_vencer: [], parcial: [], liquidada: [], cancelada: [] };
  for (const a of accounts) out[statusOf(a, today)].push(a);
  for (const list of Object.values(out)) list.sort((x, y) => x.due.localeCompare(y.due) || x.name.localeCompare(y.name));
  return out;
}

export function projectedFlow(accounts: Account[]): { receber: number; pagar: number; saldo: number } {
  const flow = { receber: 0, pagar: 0 };
  for (const a of accounts) flow[a.kind] += balanceOf(a);
  return { ...flow, saldo: flow.receber - flow.pagar };
}

/** Fluxo de caixa previsto por dia (saldos em aberto pelo vencimento) a partir de um saldo inicial. */
export function cashForecast(accounts: Account[], from: CivilDate, to: CivilDate, opening = 0) {
  const days = new Map<CivilDate, { in: number; out: number }>();
  for (const a of accounts) {
    const open = balanceOf(a);
    if (!open) continue;
    const day = a.due < from ? from : a.due; // atrasadas entram no primeiro dia
    if (day > to) continue;
    const row = days.get(day) ?? { in: 0, out: 0 };
    if (a.kind === 'receber') row.in += open;
    else row.out += open;
    days.set(day, row);
  }
  let running = opening;
  return [...days.entries()]
    .sort(([x], [y]) => x.localeCompare(y))
    .map(([date, r]) => {
      running += r.in - r.out;
      return { date, in: r.in, out: r.out, balance: running };
    });
}

