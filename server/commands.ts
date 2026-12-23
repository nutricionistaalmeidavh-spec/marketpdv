// API de comandos idempotentes. Toda escrita de negócio passa por aqui:
//   POST /api/command { commandId, action, data }
// - commandId (UUID gerado pelo cliente) torna o reenvio seguro: o mesmo id devolve o mesmo
//   resultado sem executar de novo; o mesmo id com outro conteúdo é recusado (409).
// - A permissão de cada ação é conferida no servidor antes de executar.
// - Execução, auditoria e registro de idempotência acontecem na MESMA transação.
//
// Para adicionar comandos (P1–P4): crie server/commands/<modulo>.ts chamando registerCommand e
// importe o módulo em server/commands/index.ts.
import { createHash } from 'node:crypto';
import { transaction, type Db } from './db.ts';
import { audit } from './audit.ts';
import { AppError } from './errors.ts';
import { can, type Permission } from './permissions.ts';
import { verifyPassword, type User } from './auth.ts';
import type { RateLimiter } from './auth.ts';
import { openApproval, useApproval, type ApprovalRequest } from './approvals.ts';
import { emitChange,type Topic } from './modules/rede/events.ts';
const TOPICS: Record<string,Topic[]> = { sale:['vendas','estoque','caixas','financeiro'], order:['vendas','estoque','caixas'], technician:['financeiro'], store:['configuracoes'], contract:['financeiro','vendas'], fiscal:['vendas'], product:['produtos','precos'], stock:['estoque'], purchase:['estoque','compras','financeiro'], supplier:['compras'], cash:['caixas'], receivable:['caixas','clientes','financeiro'], promotion:['precos'], customer:['clientes'], pagamentos:['configuracoes'], point:['configuracoes'], settings:['configuracoes'], finance:['financeiro'] };

export interface CommandContext {
  db: Db;
  user: User;
  now: number;
  commandId: string;
  /** Preenchido quando a ação exigiu e recebeu aprovação de outro usuário. */
  approvedBy: User | null;
}

export interface ApprovalRule {
  reason: string;
  /** Permissão que o aprovador precisa ter. */
  permission: Permission;
}

export interface CommandDef<D = unknown, R = unknown> {
  action: string;
  permission: Permission;
  /** Valida e normaliza a entrada; lance ruleError com mensagem em pt-BR. */
  parse: (data: unknown) => D;
  run: (ctx: CommandContext, data: D) => R;
  /** Quando devolve uma regra, a ação só roda com { approval: { username, password } } de outro usuário. */
  approval?: (ctx: Omit<CommandContext, 'approvedBy'>, data: D) => ApprovalRule | null;
  /** O que o dono vê no celular antes de aprovar. */
  summary?: (ctx: Omit<CommandContext, 'approvedBy'>, data: D) => [string, string][];
  /** Entidade afetada, para a auditoria. */
  entity?: (data: D, result: R) => string | null;
  /** Detalhe curto para a auditoria (campos sensíveis são omitidos automaticamente). */
  auditDetail?: (data: D, result: R) => Record<string, unknown> | null;
  /** Resultado com segredo (ex.: chave de recuperação): não é guardado para reenvio. */
  secretResult?: boolean;
}

const registry = new Map<string, CommandDef<any, any>>();

export function registerCommand<D, R>(def: CommandDef<D, R>): void {
  if (!/^[a-z][a-zA-Z]*(\.[a-z][a-zA-Z]*)+$/.test(def.action)) throw new Error('Nome de ação inválido: ' + def.action);
  if (registry.has(def.action)) throw new Error('Ação já registrada: ' + def.action);
  registry.set(def.action, def);
}

export const listCommands = () => [...registry.values()].map((d) => ({ action: d.action, permission: d.permission }));

export interface CommandInput {
  commandId: unknown;
  action: unknown;
  data?: unknown;
}

export interface CommandOutcome {
  result: unknown;
  replayed: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const requestHash = (action: string, data: unknown) =>
  createHash('sha256').update(action + '\n' + JSON.stringify(data ?? null)).digest('hex');

function splitApproval(data: unknown): { data: unknown; approval: { username?: unknown; password?: unknown; request?: unknown } | null } {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('approval' in data)) return { data, approval: null };
  const { approval, ...rest } = data as Record<string, unknown>;
  return { data: rest, approval: approval && typeof approval === 'object' ? (approval as Record<string, unknown>) : null };
}

/** Registra o pedido de aprovação desta operação exata. Só existe quando a operação precisa mesmo dela. */
export function requestApproval(db: Db, user: User, input: { action: unknown; data?: unknown }, now = Date.now()): ApprovalRequest {
  const def = typeof input.action === 'string' ? registry.get(input.action) : undefined;
  if (!def) throw new AppError(400, 'Ação desconhecida');
  if (!can(user, def.permission)) throw new AppError(403, 'Seu perfil não permite esta operação');
  const { data: raw } = splitApproval(input.data), data = def.parse(raw);
  return transaction(db, () => {
    const base = { db, user, now, commandId: '' }, rule = def.approval?.(base, data);
    if (!rule) throw new AppError(409, 'Esta operação não precisa mais de aprovação. Tente de novo');
    return openApproval(db, user, { action: def.action, hash: requestHash(def.action, raw), permission: rule.permission, reason: rule.reason, detail: def.summary?.(base, data) ?? [] }, now);
  });
}

export function executeCommand(
  db: Db,
  user: User,
  input: CommandInput,
  opts: { now?: number; limiter?: RateLimiter } = {},
): CommandOutcome {
  const now = opts.now ?? Date.now();
  if (typeof input.commandId !== 'string' || !UUID.test(input.commandId))
    throw new AppError(400, 'commandId deve ser um UUID');
  if (typeof input.action !== 'string') throw new AppError(400, 'Ação ausente');
  const commandId = input.commandId.toLowerCase();
  const def = registry.get(input.action);
  if (!def) throw new AppError(400, 'Ação desconhecida: ' + input.action);
  if (!can(user, def.permission)) throw new AppError(403, 'Seu perfil não permite esta operação');
  const { data: raw, approval } = splitApproval(input.data);
  const hash = requestHash(def.action, raw);

  const previous = db.prepare('SELECT action, user_id, request_hash, result FROM command_log WHERE command_id = ?').get(
    commandId,
  ) as { action: string; user_id: string | null; request_hash: string; result: string } | undefined;
  if (previous) {
    if (previous.request_hash !== hash || previous.user_id !== user.id)
      throw new AppError(409, 'Este commandId já foi usado com outro conteúdo');
    const stored = JSON.parse(previous.result) as unknown;
    if (stored && typeof stored === 'object' && (stored as { secret?: unknown }).secret === true)
      throw new AppError(409, 'Comando já executado; o resultado não pode ser exibido de novo');
    return { result: stored, replayed: true };
  }

  const data = def.parse(raw);

  const outer=db.isTransaction;
  const outcome = transaction(db, () => {
    const base = { db, user, now, commandId };
    let approvedBy: User | null = null;
    const rule = def.approval?.(base, data);
    if (rule) {
      if (!approval) throw new AppError(403, rule.reason, { approval: true, permission: rule.permission });
      if (typeof approval.request === 'string') approvedBy = useApproval(db, { id: approval.request, action: def.action, hash, userId: user.id, permission: rule.permission }, now);
      else {
        if (opts.limiter && !opts.limiter.hit('approval:' + user.id, now))
          throw new AppError(429, 'Muitas tentativas; aguarde um minuto');
        const approver = verifyPassword(db, approval.username, approval.password);
        if (!approver || approver.id === user.id || !can(approver, rule.permission))
          throw new AppError(403, 'Aprovação recusada: credencial inválida ou sem permissão', { approval: true });
        approvedBy = approver;
      }
    }
    const result = def.run({ ...base, approvedBy }, data) ?? null;
    audit(db, {
      at: now,
      action: def.action,
      userId: user.id,
      userName: user.name,
      entity: def.entity?.(data, result) ?? null,
      commandId,
      approvedBy: approvedBy?.name ?? null,
      detail: def.auditDetail?.(data, result) ?? null,
    });
    db.prepare(
      'INSERT INTO command_log(command_id,action,user_id,request_hash,result,created_at) VALUES(?,?,?,?,?,?)',
    ).run(commandId, def.action, user.id, hash, JSON.stringify(def.secretResult ? { secret: true } : result), now);
    return { result, replayed: false };
  });
  const topics=TOPICS[def.action.split('.')[0]];if(topics&&!outer)emitChange(...topics);
  return outcome;
}
