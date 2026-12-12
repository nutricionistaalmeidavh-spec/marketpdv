import {vaultKeyOf} from './vault.ts';
import {runDailyClosings} from './modules/operacao/monitor.ts';
// Servidor local (node:http) em 127.0.0.1. Só aceita conexões do próprio computador; o acesso pela
// rede (P3) vai ganhar um listener próprio com HTTPS e pareamento.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getSetting, openDb, schemaVersion, type Db } from './db.ts';
import { autoBackup, backupDirOf, createBackup, inspectBackup, listBackups, restoreBackup, retentionOf } from './backup.ts';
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
import './routes/index.ts';
import {createRealtime} from './modules/rede/realtime.ts';
import {onChange} from './modules/rede/events.ts';
import { serveStatic } from './static.ts';
import { findRoute, type Route, type RouteContext } from './routes.ts';

export { registerRoute, type Route, type RouteContext } from './routes.ts';

export const COOKIE = 'mpdv_session';
const BODY_LIMIT = 1024 * 1024;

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
  /** Arquivo do banco e pasta de dados: habilitam backup e restauração. */
  dbPath?: string;
  dataDir?: string;
  /** Intervalo da checagem de backup automático (0 desliga). Padrão: 1 h. */
  autoBackupEveryMs?: number;
  port?: number;
  /** Para testes: relógio controlado. */
  now?: () => number;
  /** Avisado quando a restauração troca o banco (o servidor da rede local passa a usar o novo). */
  onDbReplaced?: (db: Db) => void;
  /** Pasta do build da tela (dist/) para o app instalado; sem ela, só a API. */
  staticDir?: string;
  canRestore?:()=>boolean;
}

export function createLocalServer(opts: LocalServerOptions): Server {
  // `db` muda depois de uma restauração: rotas e comandos sempre leem a variável atual.
  let db = opts.db;
  const now = opts.now ?? Date.now;
  const loginLimiter = new RateLimiter(10, 60_000);
  const approvalLimiter = new RateLimiter(10, 60_000);
  const ipLimiter = new RateLimiter(30,60_000);
  let active=0;

  const server = createServer(async (req, res) => {
    active++;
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
      const route = builtin.get(req.method + ' ' + url.pathname) ?? findRoute(req.method ?? '', url.pathname);
      if (!route && req.method === 'GET' && opts.staticDir && !url.pathname.startsWith('/api/') && serveStatic(opts.staticDir, url.pathname, res)) return;
      if (!route) throw new AppError(404, 'Não encontrado');
      if (!route.public && !user) throw new AppError(401, 'Entre no MarketPDV');
      if (route.permission && !can(user, route.permission)) throw new AppError(403, 'Seu perfil não permite esta operação');
      if(url.pathname==='/api/backups/restore'&&active>1)throw new AppError(409,'Há operações em andamento. Tente restaurar novamente depois.');
      const out = await route.handler(ctx);
      if (!res.headersSent) send(res, 200, out ?? { ok: true });
    } catch (e) {
      if (res.headersSent) return void res.end();
      if (e instanceof AppError) return send(res, e.status, { error: e.message, ...e.extra });
      console.error('[marketpdv]', e);
      send(res, 500, { error: 'Erro interno. Confira a operação antes de repetir.' });
    }finally{active--;}
  });

  const builtin = new Map<string, Route>();
  const add = (r: Route) => builtin.set(r.method + ' ' + r.path, r);
  const clientKey = (ctx: RouteContext, who: unknown) =>
    (ctx.req.socket.remoteAddress ?? '') + ':' + String(who ?? '').toLowerCase().slice(0, 40);
  const field = (b: unknown, k: string) =>
    b && typeof b === 'object' ? (b as Record<string, unknown>)[k] : undefined;

  add({ method: 'GET', path: '/api/health', public: true, handler: () => ({ ok: true, schemaVersion: schemaVersion(db),instance:process.env.MARKETPDV_INSTANCE||undefined }) });

  add({method:'GET',path:'/api/update/readiness',public:true,handler:()=>({ready:!db.prepare("SELECT 1 FROM cash_shifts WHERE closed_at IS NULL LIMIT 1").get()&&!db.prepare("SELECT 1 FROM checkout_pix WHERE sale_id IS NULL AND status NOT IN ('cancelado') LIMIT 1").get()&&!db.prepare("SELECT 1 FROM checkout_point WHERE sale_id IS NULL AND status NOT IN ('failed','canceled','expired','refunded') LIMIT 1").get()&&!db.prepare("SELECT 1 FROM print_jobs WHERE status IN ('pendente','enviando','incerto') LIMIT 1").get()})});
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
      if (!ipLimiter.hit(ctx.req.socket.remoteAddress??'',now()) || !loginLimiter.hit(clientKey(ctx, username), now())) throw new AppError(429, 'Muitas tentativas; aguarde um minuto');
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
      if (!ipLimiter.hit(ctx.req.socket.remoteAddress??'',now()) || !loginLimiter.hit(clientKey(ctx, 'recover:' + String(username)), now()))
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

  if (opts.dataDir && opts.dbPath) {
    const dir = backupDirOf(opts.dataDir);
    const dbPath = opts.dbPath;
    const runAuto = () => {
      try {
        const r = autoBackup(db, dir, now());
        if (r.created) audit(db, { action: 'backup.auto', entity: r.created.name, detail: { removed: r.removed.length }, at: now() });
      } catch (e) {
        console.error('[marketpdv] backup automático falhou', e);
      }
    };
    const runDaily=()=>{try{runDailyClosings(db,now());}catch(e){console.error('[marketpdv] fechamento diário falhou',e);}};
    const every = opts.autoBackupEveryMs ?? 3600_000;
    if (every > 0) {
      const job=()=>{runAuto();runDaily();};
      setImmediate(job);
      const timer = setInterval(job, every);
      timer.unref();
      server.on('close', () => clearInterval(timer));
    }

    add({
      method: 'GET',
      path: '/api/backups',
      permission: 'backup',
      handler: () => ({
        backups: listBackups(dir),
        auto: getSetting<boolean>(db, 'backup.auto', true) !== false,
        retention: retentionOf(db),
      }),
    });

    add({
      method: 'POST',
      path: '/api/backups',
      permission: 'backup',
      handler: ({ user,body }) => {
        const password=body&&typeof body==='object'&&'password' in body?body.password:undefined;
        const m = createBackup(db, dir, 'manual', now(),password);
        audit(db, { action: 'backup.create', userId: user!.id, userName: user!.name, entity: m.name, at: now() });
        return { backup: m };
      },
    });

    add({
      method: 'POST',
      path: '/api/backups/preview',
      permission: 'backup',
      handler: ({ body }) => ({ preview: inspectBackup(dir, field(body, 'name'),body&&typeof body==='object'&&'password' in body?body.password:undefined,vaultKeyOf(db)) }),
    });

    add({
      method: 'POST',
      path: '/api/backups/restore',
      permission: 'backup',
      handler: (ctx) => {
        if (field(ctx.body, 'confirm') !== 'RESTAURAR') throw new AppError(400, 'Digite RESTAURAR para confirmar');
        if(opts.canRestore&&!opts.canRestore())throw new AppError(409,'Desligue a rede local e aguarde a fila de impressão antes de restaurar.');
        if(db.prepare('SELECT 1 FROM cash_shifts WHERE closed_at IS NULL LIMIT 1').get())throw new AppError(409,'Feche todos os caixas antes de restaurar.');
        if(db.prepare("SELECT 1 FROM checkout_pix WHERE sale_id IS NULL AND status NOT IN ('cancelado') LIMIT 1").get()||db.prepare("SELECT 1 FROM checkout_point WHERE sale_id IS NULL AND status NOT IN ('failed','canceled','expired','refunded') LIMIT 1").get())throw new AppError(409,'Resolva pagamentos pendentes antes de restaurar.');
        if(db.prepare("SELECT 1 FROM print_jobs WHERE status IN ('pendente','enviando','incerto') LIMIT 1").get())throw new AppError(409,'Resolva impressões pendentes antes de restaurar.');
        const who = ctx.user!;
        const vaultKey=vaultKeyOf(db);
        let out: ReturnType<typeof restoreBackup>;
        try {
          out = restoreBackup({ db, dbPath, dir, name: field(ctx.body, 'name'), now: now(),password:ctx.body&&typeof ctx.body==='object'&&'password' in ctx.body?ctx.body.password:undefined });
        } catch (e) {
          if (!db.isOpen) {db=openDb(dbPath,{vaultKey});opts.onDbReplaced?.(db);}
          throw e;
        }
        db = out.db;
        opts.onDbReplaced?.(db);
        audit(db, {
          action: 'backup.restore',
          userId: who.id,
          userName: who.name,
          entity: out.preview.manifest.name,
          detail: { previous: out.previous.name },
          at: now(),
        });
        ctx.res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
        return { restored: out.preview, previous: out.previous };
      },
    });
  }

  server.requestTimeout=30000;server.headersTimeout=10000;server.keepAliveTimeout=5000;
  const realtime=createRealtime(server,{lan:()=>false,secure:false,verifyDevice:()=>null,authorizeLocal:req=>!!sessionUser(db,cookieToken(req),now())});
  const off=onChange(topics=>realtime.changed(...topics));
  server.once('close',()=>{off();realtime.close();});
  return server;
}

export function listen(server: Server, port = 4317): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}
