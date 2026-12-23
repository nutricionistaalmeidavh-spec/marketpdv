// Aprovação à distância: a loja pede, o dono responde pelo celular. O pedido guarda a impressão digital da operação;
// se um centavo mudar, a aprovação não serve. Quem decide se ainda vale é sempre a loja, no próprio relógio.
import { randomUUID } from 'node:crypto';
import type { Db } from './db.ts';
import { AppError, check } from './errors.ts';
import type { User } from './auth.ts';
import type { Permission } from './permissions.ts';

export const APPROVAL_MS = 30 * 60_000;
export type ApprovalStatus = 'pendente' | 'aprovado' | 'recusado' | 'usado' | 'cancelado' | 'vencido';
export interface ApprovalRequest { id: string; permission: Permission; reason: string; detail: [string, string][]; userName: string; status: ApprovalStatus; decidedBy: string; note: string; createdAt: number; expiresAt: number }
type Row = Record<string, any>;
const toRequest = (r: Row, now: number): ApprovalRequest => ({ id: r.id, permission: r.permission, reason: r.reason, detail: JSON.parse(r.detail), userName: r.user_name, status: ['pendente', 'aprovado'].includes(r.status) && r.expires_at <= now ? 'vencido' : r.status, decidedBy: r.decided_by, note: r.note, createdAt: r.created_at, expiresAt: r.expires_at });

export function openApproval(db: Db, user: User, p: { action: string; hash: string; permission: Permission; reason: string; detail: [string, string][] }, now: number): ApprovalRequest {
  const old = db.prepare("SELECT * FROM approval_requests WHERE user_id = ? AND action = ? AND request_hash = ? AND status IN ('pendente','aprovado') AND expires_at > ?").get(user.id, p.action, p.hash, now) as Row | undefined;
  if (old) return toRequest(old, now);
  check((db.prepare("SELECT COUNT(*) n FROM approval_requests WHERE status = 'pendente' AND expires_at > ?").get(now) as Row).n < 20, 'Há muitos pedidos esperando resposta. Use o login do gerente');
  const id = randomUUID();
  db.prepare('INSERT INTO approval_requests(id,action,request_hash,permission,reason,detail,user_id,user_name,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, p.action, p.hash, p.permission, p.reason, JSON.stringify(p.detail), user.id, user.name, now, now + APPROVAL_MS);
  return readApproval(db, id, user.id, now);
}
export function readApproval(db: Db, id: string, userId: string, now: number): ApprovalRequest {
  const r = db.prepare('SELECT * FROM approval_requests WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined;
  check(r, 'Pedido de aprovação não encontrado');
  return toRequest(r, now);
}
/** Quem pediu desistiu. */
export const cancelApproval = (db: Db, id: string, userId: string, now: number) => { db.prepare("UPDATE approval_requests SET status = 'cancelado', decided_at = ? WHERE id = ? AND user_id = ? AND status IN ('pendente','aprovado')").run(now, id, userId); };
export const pendingApprovals = (db: Db, now: number): ApprovalRequest[] => (db.prepare("SELECT * FROM approval_requests WHERE status = 'pendente' AND expires_at > ? ORDER BY created_at LIMIT 20").all(now) as Row[]).map((r) => toRequest(r, now));

export function decideApproval(db: Db, d: { id: string; accept: boolean; note: string; who: string }, now: number): string {
  const row = db.prepare('SELECT * FROM approval_requests WHERE id = ?').get(d.id) as Row | undefined;
  check(row, 'Este pedido não existe mais na loja');
  const r = toRequest(row, now);
  check(r.status !== 'vencido', 'O pedido venceu. Peça para a loja enviar de novo');
  check(r.status === 'pendente', r.status === 'cancelado' ? 'A loja já desistiu deste pedido' : 'Este pedido já tinha sido respondido');
  db.prepare('UPDATE approval_requests SET status = ?, decided_by = ?, note = ?, decided_at = ? WHERE id = ?').run(d.accept ? 'aprovado' : 'recusado', d.who, d.note, now, d.id);
  return d.accept ? 'Aprovado' : 'Recusado';
}

/** Usa a aprovação na mesma transação da operação: se ela falhar, a aprovação continua valendo. */
export function useApproval(db: Db, p: { id: string; action: string; hash: string; userId: string; permission: Permission }, now: number): User {
  const row = db.prepare('SELECT * FROM approval_requests WHERE id = ? AND user_id = ? AND action = ? AND request_hash = ? AND permission = ?').get(p.id, p.userId, p.action, p.hash, p.permission) as Row | undefined;
  if (!row || toRequest(row, now).status !== 'aprovado') throw new AppError(403, 'Esta aprovação não vale mais. Peça de novo', { approval: true, permission: p.permission });
  db.prepare("UPDATE approval_requests SET status = 'usado' WHERE id = ?").run(p.id);
  return { id: 'app:' + p.id, username: '', name: `${row.decided_by} (celular)`, role: 'manager', permissions: null, active: true, credentialVersion: 0, createdAt: now, recoveryConfigured: false };
}
