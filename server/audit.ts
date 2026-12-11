// Auditoria imutável (gatilhos no banco bloqueiam UPDATE e DELETE).
import type { Db } from './db.ts';

export interface AuditEntry {
  action: string;
  userId?: string | null;
  userName?: string | null;
  entity?: string | null;
  commandId?: string | null;
  approvedBy?: string | null;
  detail?: Record<string, unknown> | null;
  at?: number;
}

const SECRET_KEYS = /pass|senha|token|code|hash|secret/i;

/** Remove campos sensíveis e limita o tamanho do detalhe gravado. */
export function safeDetail(v: Record<string, unknown> | null | undefined): string | null {
  if (!v) return null;
  const clean = JSON.stringify(v, (k, val) => (k && SECRET_KEYS.test(k) ? '[omitido]' : val));
  return clean.length > 4000 ? clean.slice(0, 4000) : clean;
}

export function audit(db: Db, e: AuditEntry): void {
  db.prepare(
    `INSERT INTO audit_log(at,user_id,user_name,action,entity,command_id,approved_by,detail)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).run(
    e.at ?? Date.now(),
    e.userId ?? null,
    e.userName ?? null,
    e.action,
    e.entity ?? null,
    e.commandId ?? null,
    e.approvedBy ?? null,
    safeDetail(e.detail),
  );
}

export interface AuditQuery {
  q?: string;
  action?: string;
  userId?: string;
  from?: number;
  to?: number;
  before?: number; // cursor: id da última linha da página anterior
  limit?: number;
}

export interface AuditRow {
  id: number;
  at: number;
  userId: string | null;
  userName: string | null;
  action: string;
  entity: string | null;
  commandId: string | null;
  approvedBy: string | null;
  detail: unknown;
}

/** Busca paginada por cursor (id decrescente), usando os índices. */
export function searchAudit(db: Db, query: AuditQuery = {}): { rows: AuditRow[]; next: number | null } {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (query.before !== undefined) (where.push('id < ?'), args.push(query.before));
  if (query.action) (where.push('action = ?'), args.push(query.action));
  if (query.userId) (where.push('user_id = ?'), args.push(query.userId));
  if (query.from !== undefined) (where.push('at >= ?'), args.push(query.from));
  if (query.to !== undefined) (where.push('at < ?'), args.push(query.to));
  if (query.q) {
    const like = '%' + query.q.slice(0, 100).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    where.push(
      "(action LIKE ? ESCAPE '\\' OR user_name LIKE ? ESCAPE '\\' OR entity LIKE ? ESCAPE '\\' OR approved_by LIKE ? ESCAPE '\\')",
    );
    args.push(like, like, like, like);
  }
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const sql =
    'SELECT * FROM audit_log' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY id DESC LIMIT ?';
  const raw = db.prepare(sql).all(...args, limit + 1) as Record<string, unknown>[];
  const rows = raw.slice(0, limit).map((r) => ({
    id: r.id as number,
    at: r.at as number,
    userId: r.user_id as string | null,
    userName: r.user_name as string | null,
    action: r.action as string,
    entity: r.entity as string | null,
    commandId: r.command_id as string | null,
    approvedBy: r.approved_by as string | null,
    detail: r.detail ? JSON.parse(r.detail as string) : null,
  }));
  return { rows, next: raw.length > limit ? rows.at(-1)!.id : null };
}
