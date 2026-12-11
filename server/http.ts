// Servidor local (node:http) em 127.0.0.1. Só aceita conexões do próprio computador; o acesso pela
// rede (P3) vai ganhar um listener próprio com HTTPS e pareamento.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { schemaVersion, type Db } from './db.ts';
import { AppError } from './errors.ts';
import { audit, searchAudit } from './audit.ts';
import { can, type Permission } from './permissions.ts';
import {
  RateLimiter,
  createSession,
  listUsers,
  publicUser,
  recoverWithKey,
  revokeSession,
  sessionUser,
  setupAdmin,
  userCount,
  verifyPassword,
  SESSION_TTL_MS,
  type User,
} from './auth.ts';
import { executeCommand, listCommands } from './commands.ts';
import './commands/index.ts';

export const COOKIE = 'mpdv_session';
const BODY_LIMIT = 1024 * 1024;

export interface RouteContext {
  db: Db;
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  user: User | null;
  /** Corpo JSON já lido (POST/PUT). */
  body: unknown;
  setSession: (u: User) => void;
  clearSession: () => void;
}

export interface Route {
  method: 'GET' | 'POST';
  path: string;
  /** true = não exige login. */
  public?: boolean;
  permission?: Permission;
  handler: (ctx: RouteContext) => unknown | Promise<unknown>;
}

const routes = new Map<string, Route>();
/** Rotas extras (relatórios, backup, etc.). Escritas de negócio devem ser comandos, não rotas. */
export function registerRoute(r: Route): void {
  const key = r.method + ' ' + r.path;
  if (routes.has(key)) throw new Error('Rota já registrada: ' + key);
  routes.set(key, r);
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const isJson = (req: IncomingMessage) => /^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '');

function send(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req: IncomingMessage, limit = BODY_LIMIT): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new AppError(413, 'Requisição grande demais'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!size) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new AppError(400, 'JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

const cookieToken = (req: IncomingMessage) =>
  (req.headers.cookie || '')
    .split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(COOKIE + '='))
    ?.slice(COOKIE.length + 1) ?? null;

export interface LocalServerOptions {
  db: Db;
  port?: number;
  /** Para testes: relógio controlado. */
  now?: () => number;
}

export function createLocalServer(opts: LocalServerOptions): Server {
  const { db } = opts;
  const now = opts.now ?? Date.now;
  const loginLimiter = new RateLimiter(10, 60_000);
  const approvalLimiter = new RateLimiter(10, 60_000);

  const server = createServer(async (req, res) => {
    try {
      if (!LOOPBACK.has(req.socket.remoteAddress ?? ''))
        throw new AppError(403, 'Acesso permitido somente neste computador');
      const port = (server.address() as AddressInfo | null)?.port;
      const host = req.headers.host ?? '';
      // Bloqueia DNS rebinding: o Host precisa ser o próprio loopback.
      if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host))
        throw new AppError(403, 'Host inválido');
      const url = new URL(req.url ?? '/', 'http://' + host);
      let body: unknown = undefined;
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        // Com Origin precisa ser o próprio servidor (ou o Vite em dev); sem Origin, só JSON.
        const allowed = [`http://127.0.0.1:${port}`, `http://localhost:${port}`, 'http://127.0.0.1:5173', 'http://localhost:5173'];
        if (origin ? !allowed.includes(origin) : false) throw new AppError(403, 'Origem inválida');
        if (!isJson(req)) throw new AppError(415, 'Envie JSON');
        body = await readBody(req);
      }
      const token = cookieToken(req);
      const user = sessionUser(db, token, now());
      const ctx: RouteContext = {
        db,
        req,
        res,
        url,
        user,
        body,
        setSession: (u) => {
          const t = createSession(db, u, now());
          res.setHeader(
            'Set-Cookie',
            `${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_MS / 1000}`,
          );
        },
        clearSession: () => {
          if (token) revokeSession(db, token);
          res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
        },
      };
      const route = routes.get(req.method + ' ' + url.pathname) ?? builtin.get(req.method + ' ' + url.pathname);
      if (!route) throw new AppError(404, 'Não encontrado');
      if (!route.public && !user) throw new AppError(401, 'Entre no MarketPDV');
      if (route.permission && !can(user, route.permission)) throw new AppError(403, 'Seu perfil não permite esta operação');
      const out = await route.handler(ctx);
      if (!res.headersSent) send(res, 200, out ?? { ok: true });
    } catch (e) {
      if (res.headersSent) return void res.end();
      if (e instanceof AppError) return send(res, e.status, { error: e.message, ...e.extra });
      console.error('[marketpdv]', e);
      send(res, 500, { error: 'Erro interno. Nenhum dado foi alterado.' });
    }
  });

  const builtin = new Map<string, Route>();
  const add = (r: Route) => builtin.set(r.method + ' ' + r.path, r);
  const clientKey = (ctx: RouteContext, who: unknown) =>
    (ctx.req.socket.remoteAddress ?? '') + ':' + String(who ?? '').toLowerCase().slice(0, 40);
  const field = (b: unknown, k: string) =>
    b && typeof b === 'object' ? (b as Record<string, unknown>)[k] : undefined;

  add({ method: 'GET', path: '/api/health', public: true, handler: () => ({ ok: true, schemaVersion: schemaVersion(db) }) });

  add({
    method: 'GET',
    path: '/api/auth/status',
    public: true,
    handler: ({ user }) => ({ setup: userCount(db) === 0, user: user ? publicUser(user) : null }),
  });

  add({
    method: 'POST',
    path: '/api/auth/setup',
    public: true,
    handler: (ctx) => {
      const u = setupAdmin(db, { username: field(ctx.body, 'username'), name: field(ctx.body, 'name'), password: field(ctx.body, 'password') }, now());
      audit(db, { action: 'auth.setup', userId: u.id, userName: u.name, entity: u.id, at: now() });
      ctx.setSession(u);
      return { user: publicUser(u) };
    },
  });

  add({
    method: 'POST',
    path: '/api/auth/login',
    public: true,
    handler: (ctx) => {
      const username = field(ctx.body, 'username');
      if (!loginLimiter.hit(clientKey(ctx, username), now())) throw new AppError(429, 'Muitas tentativas; aguarde um minuto');
      const u = verifyPassword(db, username, field(ctx.body, 'password'));
      if (!u) {
        audit(db, { action: 'auth.loginFailed', detail: { username: String(username ?? '').slice(0, 40) }, at: now() });
        throw new AppError(401, 'Login ou senha inválidos');
      }
      ctx.setSession(u);
      audit(db, { action: 'auth.login', userId: u.id, userName: u.name, at: now() });
      return { user: publicUser(u) };
    },
  });

  add({
    method: 'POST',
    path: '/api/auth/logout',
    public: true,
    handler: (ctx) => {
      if (ctx.user) audit(db, { action: 'auth.logout', userId: ctx.user.id, userName: ctx.user.name, at: now() });
      ctx.clearSession();
      return { ok: true };
    },
  });

  add({
    method: 'POST',
    path: '/api/auth/recover',
    public: true,
    handler: (ctx) => {
      const username = field(ctx.body, 'username');
      if (!loginLimiter.hit(clientKey(ctx, 'recover:' + String(username)), now()))
        throw new AppError(429, 'Muitas tentativas; aguarde um minuto');
      const u = recoverWithKey(db, { username, code: field(ctx.body, 'code'), password: field(ctx.body, 'password') });
      audit(db, { action: 'auth.recover', userId: u.id, userName: u.name, entity: u.id, at: now() });
      return { ok: true };
    },
  });

  add({ method: 'GET', path: '/api/me', handler: ({ user }) => ({ user: publicUser(user!) }) });
  add({ method: 'GET', path: '/api/commands', handler: () => ({ commands: listCommands() }) });
  add({ method: 'GET', path: '/api/users', permission: 'users', handler: () => ({ users: listUsers(db).map(publicUser) }) });

  add({
    method: 'POST',
    path: '/api/command',
    handler: ({ user, body }) => {
      const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
      return executeCommand(db, user!, { commandId: b.commandId, action: b.action, data: b.data }, { now: now(), limiter: approvalLimiter });
    },
  });

  add({
    method: 'GET',
    path: '/api/audit',
    permission: 'audit',
    handler: ({ url }) => {
      const p = url.searchParams;
      const int = (k: string) => {
        const v = p.get(k);
        if (v == null || v === '') return undefined;
        const n = Number(v);
        if (!Number.isSafeInteger(n) || n < 0) throw new AppError(400, 'Parâmetro inválido: ' + k);
        return n;
      };
      return searchAudit(db, {
        q: p.get('q') ?? undefined,
        action: p.get('action') ?? undefined,
        userId: p.get('userId') ?? undefined,
        from: int('from'),
        to: int('to'),
        before: int('before'),
        limit: int('limit'),
      });
    },
  });

  return server;
}

export function listen(server: Server, port = 4317): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}
