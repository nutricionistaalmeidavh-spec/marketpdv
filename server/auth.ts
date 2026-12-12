// Autenticação local: primeiro acesso sem senha padrão, login individual, sessão com expiração e
// chave de recuperação de uso único. Portado de POSPDV server/auth.js para tabelas SQLite.
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { transaction, type Db } from './db.ts';
import { AppError, check } from './errors.ts';
import { isRole, permissionsOf, type Permission, type Role } from './permissions.ts';

export const SESSION_TTL_MS = 12 * 3600_000;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export interface User {
  id: string;
  username: string;
  name: string;
  role: Role;
  permissions: Permission[] | null;
  active: boolean;
  credentialVersion: number;
  createdAt: number;
  recoveryConfigured: boolean;
}

interface UserRow {
  id: string;
  username: string;
  name: string;
  role: string;
  permissions: string | null;
  active: number;
  password_salt: string;
  password_hash: string;
  recovery_hash: string | null;
  credential_version: number;
  created_at: number;
}

const toUser = (r: UserRow): User => {
  if (!isRole(r.role)) throw new Error('Perfil inválido no banco');
  return {
    id: r.id,
    username: r.username,
    name: r.name,
    role: r.role,
    permissions: r.permissions ? (JSON.parse(r.permissions) as Permission[]) : null,
    active: r.active === 1,
    credentialVersion: r.credential_version,
    createdAt: r.created_at,
    recoveryConfigured: r.recovery_hash != null,
  };
};

/** Usuário para a tela: sem hashes, com as permissões efetivas. */
export const publicUser = (u: User) => ({ ...u, effectivePermissions: permissionsOf(u) });

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
export const validUsername = (v: string) => /^[a-z0-9._-]{3,40}$/.test(v);
export const validPassword = (p: unknown): p is string =>
  typeof p === 'string' && p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX;
const PASSWORD_MSG = `Senha deve ter de ${PASSWORD_MIN} a ${PASSWORD_MAX} caracteres`;

function passwordData(password: string) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: scryptSync(password, salt, 64).toString('hex') };
}

const DUMMY_SALT = '0'.repeat(32);

const rowByUsername = (db: Db, username: string) =>
  db.prepare('SELECT * FROM users WHERE username = ?').get(norm(username)) as UserRow | undefined;

export function getUser(db: Db, id: string): User | null {
  const r = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  return r ? toUser(r) : null;
}

export function listUsers(db: Db): User[] {
  return (db.prepare('SELECT * FROM users ORDER BY name').all() as unknown as UserRow[]).map(toUser);
}

export const userCount = (db: Db) => (db.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n;

/** Confere login e senha em tempo constante; devolve null sem dizer qual dos dois errou. */
export function verifyPassword(db: Db, username: unknown, password: unknown): User | null {
  if (typeof password !== 'string' || password.length > PASSWORD_MAX) return null;
  const r = rowByUsername(db, String(username ?? ''));
  if (!r || r.active !== 1) {
    scryptSync(password, DUMMY_SALT, 64);
    return null;
  }
  const expected = Buffer.from(r.password_hash, 'hex');
  const actual = scryptSync(password, r.password_salt, 64);
  return expected.length === 64 && timingSafeEqual(expected, actual) ? toUser(r) : null;
}

export interface NewUser {
  username: unknown;
  name: unknown;
  password: unknown;
  role: unknown;
}

export function insertUser(db: Db, p: NewUser, now = Date.now()): User {
  const username = norm(p.username);
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  check(validUsername(username), 'Login deve ter de 3 a 40 caracteres: letras minúsculas, números, ponto, hífen ou _');
  check(name && name.length <= 120, 'Informe o nome (até 120 caracteres)');
  check(validPassword(p.password), PASSWORD_MSG);
  check(isRole(p.role), 'Perfil inválido');
  check(!rowByUsername(db, username), 'Login já cadastrado');
  const id = randomUUID();
  const { salt, hash } = passwordData(p.password);
  db.prepare(
    `INSERT INTO users(id,username,name,role,permissions,active,password_salt,password_hash,credential_version,created_at)
     VALUES(?,?,?,?,NULL,1,?,?,1,?)`,
  ).run(id, username, name, p.role, salt, hash, now);
  return getUser(db, id)!;
}

/** Primeiro acesso: só funciona com o banco sem usuários e cria o administrador. */
export function setupAdmin(db: Db, p: Omit<NewUser, 'role'>, now = Date.now()): User {
  return transaction(db, () => {
    if (userCount(db) > 0) throw new AppError(409, 'Administrador já configurado');
    return insertUser(db, { ...p, role: 'admin' }, now);
  });
}

export function setPassword(db: Db, userId: string, password: unknown): void {
  check(validPassword(password), PASSWORD_MSG);
  const { salt, hash } = passwordData(password);
  db.prepare(
    `UPDATE users SET password_salt = ?, password_hash = ?, recovery_hash = NULL,
       credential_version = credential_version + 1 WHERE id = ?`,
  ).run(salt, hash, userId);
  revokeUserSessions(db, userId);
}

// ---------- Sessões ----------

export function createSession(db: Db, user: User, now = Date.now()): string {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare(
    'INSERT INTO sessions(token_hash,user_id,credential_version,created_at,expires_at) VALUES(?,?,?,?,?)',
  ).run(sha256(token), user.id, user.credentialVersion, now, now + SESSION_TTL_MS);
  return token;
}

/** Usuário da sessão, relido a cada requisição: desativar ou trocar senha derruba na hora. */
export function sessionUser(db: Db, token: string | null | undefined, now = Date.now()): User | null {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const s = db.prepare('SELECT user_id, credential_version, expires_at FROM sessions WHERE token_hash = ?').get(
    sha256(token),
  ) as { user_id: string; credential_version: number; expires_at: number } | undefined;
  if (!s) return null;
  const u = getUser(db, s.user_id);
  if (!u || !u.active || u.credentialVersion !== s.credential_version || now > s.expires_at) {
    revokeSession(db, token);
    return null;
  }
  return u;
}

export function revokeSession(db: Db, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function revokeUserSessions(db: Db, userId: string): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

// ---------- Chave de recuperação local ----------

/** Gera a chave (48 hex). Só o hash fica no banco; a chave aparece uma única vez na tela. */
export function generateRecoveryKey(db: Db, userId: string): string {
  const u = getUser(db, userId);
  check(u && u.active, 'Usuário não encontrado ou inativo');
  const code = randomBytes(24).toString('hex');
  db.prepare('UPDATE users SET recovery_hash = ? WHERE id = ?').run(sha256(code), userId);
  return code;
}

/** Troca a senha com a chave; a chave é consumida e todas as sessões do usuário caem. */
export function recoverWithKey(db: Db, p: { username: unknown; code: unknown; password: unknown }): User {
  const code = typeof p.code === 'string' ? p.code.trim().toLowerCase() : '';
  check(/^[a-f0-9]{48}$/.test(code), 'Chave de recuperação inválida');
  check(validPassword(p.password), PASSWORD_MSG);
  return transaction(db, () => {
    const r = rowByUsername(db, String(p.username ?? ''));
    const expected = Buffer.from(r?.recovery_hash ?? '0'.repeat(64), 'hex');
    const actual = Buffer.from(sha256(code), 'hex');
    const ok = r && r.active === 1 && r.recovery_hash && timingSafeEqual(expected, actual);
    if (!ok) throw new AppError(401, 'Usuário ou chave de recuperação inválidos');
    setPassword(db, r.id, p.password);
    return getUser(db, r.id)!;
  });
}

// ---------- Limite de tentativas ----------

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly max: number;
  private readonly windowMs: number;
  constructor(max = 10, windowMs = 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }
  /** Registra a tentativa; devolve false quando a chave passou do limite. */
  hit(key: string, now = Date.now()): boolean {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    // Não expulsa chaves ainda bloqueadas nem acumula tentativas sem limite.
    if (!this.hits.has(key) && this.hits.size >= 1000) {
      for (const [k, times] of this.hits) if (!times.some(t => now - t < this.windowMs)) this.hits.delete(k);
      if (this.hits.size >= 1000) return false;
    }
    if (list.length >= this.max) return false;
    list.push(now);
    this.hits.set(key, list);
    return true;
  }
}
