// Comandos do financeiro (P2). Toda regra vive em src/features/financeiro; aqui só validação de
// forma, permissão e gravação. Erros de regra do domínio (RuleError) viram 400 com a mesma mensagem.
import { randomUUID } from 'node:crypto';
import { registerCommand, type CommandContext } from '../commands.ts';
import { ruleError } from '../errors.ts';
import { applyFinance } from '../modules/financeiro/repo.ts';
import { originAccount } from '../modules/financeiro/operacao.ts';
import { RuleError } from '../../src/features/financeiro/erros.ts';
import {
  addInterest, cancelAccount, createAccount, editInstallment, generateRecurrences, saveRule, setRuleActive, settle,
  type Ctx, type CreateInput, type SettleInput,
} from '../../src/features/financeiro/contas.ts';
import { addMonths, storeDay } from '../../src/features/financeiro/datas.ts';
import { ignoreEntry, importOfx, reconcile, saveBank } from '../../src/features/financeiro/ofx.ts';
import type { BankState } from '../../src/features/financeiro/ofx.ts';

const obj = (v: unknown): Record<string, any> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw ruleError('Dados inválidos');
  return v as Record<string, any>;
};

/** Executa a regra do domínio com ids e horário do servidor. */
function run<R>(ctx: CommandContext, fn: (s: BankState, c: Ctx) => R): R {
  const c: Ctx = { now: new Date(ctx.now).toISOString(), id: randomUUID };
  try {
    return applyFinance(ctx.db, ctx.user.id, (s) => fn(s, c));
  } catch (e) {
    if (e instanceof RuleError) throw ruleError(e.message);
    throw e;
  }
}

const finance = <D>(action: string, parse: (v: unknown) => D, fn: (s: BankState, d: D, c: Ctx, ctx: CommandContext) => unknown, entity?: (d: D, r: any) => string | null) =>
  registerCommand({
    action,
    permission: 'finance',
    parse,
    run: (ctx, d) => run(ctx, (s, c) => fn(s, d, c, ctx)),
    entity: entity ?? ((_d, r) => (r && typeof r === 'object' && 'id' in r ? String(r.id) : null)),
  });

finance(
  'finance.accountCreate',
  (v) => {
    const d = obj(v);
    if(originAccount(d.requestId))throw ruleError('Identificador reservado às operações de venda e compra');
    // Parcelado sem requestId do cliente: o commandId já garante idempotência do comando inteiro.
    return { ...d, requestId: typeof d.requestId === 'string' ? d.requestId : undefined } as CreateInput;
  },
  (s, d, c) => {
    const n = d.installments ?? 1;
    const list = createAccount(s, n > 1 && !d.requestId ? { ...d, requestId: c.id() } : d, c);
    return { id: list[0].id, ids: list.map((a) => a.id) };
  },
);

finance('finance.settle', (v) => obj(v) as SettleInput, (s, d, c) => {
  const a = settle(s, { id: d.id, amount: d.amount, method: d.method, settlementId: d.settlementId }, c);
  return { id: a.id };
});

finance('finance.cancel', (v) => obj(v) as { id: string; reason: string }, (s,d)=>{if(originAccount(s.accounts.find(a=>a.id===d.id)?.requestId))throw ruleError('Cancele pela operação de origem');return {id:cancelAccount(s,d).id};});

finance('finance.editInstallment', (v) => obj(v) as { id: string; amount: number; due: string }, (s,d)=>{if(originAccount(s.accounts.find(a=>a.id===d.id)?.requestId))throw ruleError('Edite pela operação de origem');return {id:editInstallment(s,d).id};});

finance(
  'finance.interest',
  (v) => obj(v) as { id: string; amount: number; reason: string; requestId: string },
  (s, d, c) => ({ id: addInterest(s, d, c).id }),
);

finance('finance.ruleSave', (v) => obj(v) as Parameters<typeof saveRule>[1], (s, d) => ({ id: saveRule(s, d).id }));

finance('finance.ruleActive', (v) => obj(v) as { id: string; active: boolean }, (s, d) => ({ id: setRuleActive(s, d.id, d.active === true).id }));

finance(
  'finance.recurrenceGenerate',
  (v) => obj(v ?? {}) as { until?: string },
  (s, d, c, ctx) => {
    const today = storeDay(ctx.now);
    return { id: 'recorrencias', generated: generateRecurrences(s, d.until ?? addMonths(today, 1), today, c) };
  },
);

finance('finance.bankSave', (v) => obj(v) as { id: string; name: string; opening: number; active?: boolean }, (s, d) => ({ id: saveBank(s, d).id }));

finance(
  'finance.ofxImport',
  (v) => {
    const d = obj(v);
    if (typeof d.raw !== 'string' || d.raw.length > 2_000_000) throw ruleError('Arquivo OFX inválido ou muito grande');
    return d as { bankId: string; raw: string };
  },
  (s, d, c) => ({ id: d.bankId, ...importOfx(s, d, c) }),
);

finance('finance.reconcile', (v) => obj(v) as { entryId: string; accountId: string }, (s, d, c) => ({ id: reconcile(s, d, c).id }));

finance('finance.ignoreEntry', (v) => obj(v) as { entryId: string; note: string }, (s, d) => ({ id: ignoreEntry(s, d).id }));
