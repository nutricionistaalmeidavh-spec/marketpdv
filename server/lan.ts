// Servidor da rede local (P3): HTTPS/WSS para caixas secundários e celulares pareados.
// É um listener SEPARADO do servidor local (que continua só em 127.0.0.1). Regras:
// - só aceita endereços de rede privada;
// - toda chamada, exceto o pareamento, exige o token do dispositivo (x-device-token);
// - escrever exige também login de usuário (mesmas sessões e mesmo executor de comandos);
// - nada exclusivo do administrador (usuários, configurações, backup) é feito pela rede;
// - celular só roda comandos de inventário/recebimento; caixa secundário roda os de operação.
import { createServer as createHttpsServer } from 'node:https';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { audit } from './audit.ts';
import { RateLimiter, createSession, publicUser, revokeSession, sessionUser, verifyPassword, SESSION_TTL_MS } from './auth.ts';
import { executeCommand, listCommands } from './commands.ts';
import { ADMIN_ONLY, can } from './permissions.ts';
import './commands/index.ts';
import './routes/index.ts';
import {findRoute} from './routes.ts';
import { createDeviceStore, type Device } from './modules/rede/devices.ts';
import { pairingsFor } from './commands/rede.ts';
import { privateAddress } from './modules/rede/network.ts';
import { createRealtime } from './modules/rede/realtime.ts';
import { onChange } from './modules/rede/events.ts';
import { lookup } from './modules/rede/inventario.ts';
import { port as portFn } from './modules/ports.ts';

export const LAN_COOKIE = 'mpdv_lan';
const BODY_LIMIT = 64 * 1024;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

/** Comandos que cada perfil de dispositivo pode disparar (além da permissão do usuário logado). */
export function deviceMayRun(device: Device, action: string, permission: string): boolean {
  if ((ADMIN_ONLY as readonly string[]).includes(permission)) return false;
  if (device.role === 'movel') return action.startsWith('inventario.');
  return !action.startsWith('device.') && !action.startsWith('lan.');
}

export interface LanServerOptions {
  /** Banco atual. Função porque a restauração de backup troca o banco com o servidor no ar. */
  db: Db | (() => Db);
  tls: { cert: string; key: string };
  /** Pasta do build (dist/) com movel.html; ausente em testes. */
  staticDir?: string;
  now?: () => number;
}

function send(res: ServerResponse, status: number, value: unknown) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > BODY_LIMIT) {
        reject(new AppError(413, 'Requisição grande demais'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!size) return resolveBody({});
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new AppError(400, 'JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

const cookie = (req: IncomingMessage) =>
  (req.headers.cookie || '').split(';').map((v) => v.trim()).find((v) => v.startsWith(LAN_COOKIE + '='))?.slice(LAN_COOKIE.length + 1) ?? null;

export function createLanServer(opts: LanServerOptions): { server: Server; close: () => void } {
  const getDb = typeof opts.db === 'function' ? opts.db : ((d: Db) => () => d)(opts.db);
  const now = opts.now ?? Date.now;
  const pairLimiter = new RateLimiter(10, 60_000);
  const loginLimiter = new RateLimiter(10, 60_000);
  const ipLimiter=new RateLimiter(30,60000);
  const approvalLimiter = new RateLimiter(10, 60_000);
  const staticRoot = opts.staticDir ? resolve(opts.staticDir) : null;

  const server = createHttpsServer({ cert: opts.tls.cert, key: opts.tls.key, minVersion: 'TLSv1.2' }, async (req, res) => {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const db = getDb();
      const devices = createDeviceStore(db, now);
      const addr = req.socket.remoteAddress ?? '';
      if (!privateAddress(addr)) throw new AppError(403, 'Acesso só pela rede local da loja');
      const host = req.headers.host ?? '';
      const url = new URL(req.url ?? '/', `https://${host || 'localhost'}`);

      if (!url.pathname.startsWith('/lan/api/')) return await serveStatic(url.pathname, res);

      let body: unknown = {};
      if (req.method === 'POST') {
        if (req.headers.origin !== `https://${host}`) throw new AppError(403, 'Origem inválida');
        if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '')) throw new AppError(415, 'Envie JSON');
        body = await readBody(req);
      }
      const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
      const route = `${req.method} ${url.pathname}`;

      if (route === 'POST /lan/api/parear') {
        if (!pairLimiter.hit('pair:' + addr, now())) throw new AppError(429, 'Muitas tentativas; aguarde um minuto');
        const r = pairingsFor(db).consume(b.code, b.pin);
        if (!r.ok) throw new AppError(400, r.reason);
        audit(db, { action: 'device.paired', entity: r.deviceId, detail: { role: r.role }, at: now() });
        return send(res, 200, r);
      }

      const device = devices.authenticate(req.headers['x-device-token']);
      if (!device) throw new AppError(401, 'Dispositivo não pareado ou revogado');
      const token = cookie(req);
      const user = sessionUser(db, token, now());

      // Caixa secundário: mesmas leituras, sempre com dispositivo + usuário.
      // Lista explícita: não expõe configurações, usuários, backup, nem rotas administrativas.
      if(device.role==='caixa' && url.pathname.startsWith('/lan/api/caixa/')){
        if(!user)throw new AppError(401,'Entre com seu usuário');
        const path='/api/'+url.pathname.slice('/lan/api/caixa/'.length);
        const allowed=['/api/products','/api/store','/api/orders','/api/orders/photo','/api/warranties','/api/approvals','/api/approvals/cancel','/api/orders/profit','/api/tecnicos','/api/comissoes/tecnicos','/api/licenca','/api/fiscal','/api/fiscal/docs','/api/fiscal/doc','/api/fiscal/sale','/api/fiscal/pdf','/api/fiscal/xml','/api/fiscal/cep','/api/picking','/api/customers','/api/promotions','/api/checkout-settings','/api/cash/current','/api/sales/last','/api/sales/by-number','/api/sales/by-command','/api/stock','/api/purchases','/api/compras/sugestao','/api/financeiro','/api/relatorios/registros','/api/comissoes','/api/pix/cobranca','/api/sales/return-preview','/api/sales/exchange-preview','/api/point/start','/api/point/status','/api/point/cancel'];
        if(!allowed.includes(path))throw new AppError(404,'Não encontrado');
        const method=req.method??'';if(method!=='GET'&&!(method==='POST'&&['/api/pix/cobranca','/api/sales/return-preview','/api/sales/exchange-preview','/api/point/start','/api/point/cancel','/api/approvals','/api/approvals/cancel'].includes(path)))throw new AppError(405,'Método não permitido');
        const def=findRoute(method,path);
        // Só pedem login: nome e cores da loja, aviso de licença e o próprio pedido de aprovação.
        if(!def||(def.permission?!can(user,def.permission):!['/api/store','/api/licenca','/api/approvals','/api/approvals/cancel'].includes(path)))throw new AppError(403,'Seu perfil não permite esta operação');
        const localUrl=new URL(path+url.search,url.origin);
        const out=await def.handler({db,req,res,url:localUrl,user,body,setSession:()=>{},clearSession:()=>{}});
        if(!res.headersSent)return send(res,200,out??{ok:true});return;
      }
      switch (route) {
        case 'GET /lan/api/eu':
          return send(res, 200, { device: { id: device.id, name: device.name, role: device.role }, user: user ? publicUser(user) : null });
        case 'POST /lan/api/login': {
          if (!ipLimiter.hit(addr,now())||!loginLimiter.hit(addr + ':' + String(b.username ?? '').toLowerCase().slice(0, 40), now())) throw new AppError(429, 'Muitas tentativas; aguarde um minuto');
          const u = verifyPassword(db, b.username, b.password);
          if (!u) {
            audit(db, { action: 'auth.loginFailed', detail: { username: String(b.username ?? '').slice(0, 40), device: device.name }, at: now() });
            throw new AppError(401, 'Login ou senha inválidos');
          }
          const t = createSession(db, u, now());
          res.setHeader('Set-Cookie', `${LAN_COOKIE}=${t}; Path=/lan/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_MS / 1000}`);
          audit(db, { action: 'auth.login', userId: u.id, userName: u.name, detail: { device: device.name }, at: now() });
          return send(res, 200, { user: publicUser(u) });
        }
        case 'POST /lan/api/logout':
          if (token) revokeSession(db, token);
          res.setHeader('Set-Cookie', `${LAN_COOKIE}=; Path=/lan/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
          return send(res, 200, { ok: true });
        case 'GET /lan/api/consulta': {
          if (!devices.can(device, 'produto.consultar')) throw new AppError(403, 'Dispositivo sem permissão');
          try {
            return send(res, 200, lookup(url.searchParams.get('codigo'), portFn('products')(db), (id) => portFn('stock')(db, id)));
          } catch (e) {
            if (e instanceof AppError) throw e;
            throw new AppError(400, (e as Error).message);
          }
        }
        case 'POST /lan/api/command': {
          if (!user) throw new AppError(401, 'Entre com seu usuário');
          const def = listCommands().find((c) => c.action === b.action);
          if (!def) throw new AppError(400, 'Ação desconhecida');
          if (!deviceMayRun(device, def.action, def.permission)) throw new AppError(403, 'Esta operação não pode ser feita por este dispositivo');
          if (!can(user, def.permission)) throw new AppError(403, 'Seu perfil não permite esta operação');
          const data = def.action === 'inventario.contar' && b.data && typeof b.data === 'object' ? { ...(b.data as object), deviceId: device.id } : b.data;
          return send(res, 200, executeCommand(db, user, { commandId: b.commandId, action: b.action, data }, { now: now(), limiter: approvalLimiter }));
        }
      }
      throw new AppError(404, 'Não encontrado');
    } catch (e) {
      if (res.headersSent) return void res.end();
      if (e instanceof AppError) return send(res, e.status, { error: e.message, ...e.extra });
      console.error('[marketpdv:lan]', e);
      send(res, 500, { error: 'Erro interno. Nenhum dado foi alterado.' });
    }
  });

  async function serveStatic(pathname: string, res: ServerResponse) {
    if (!staticRoot) throw new AppError(404, 'Não encontrado');
    const rel = pathname === '/caixa' ? 'index.html' : pathname === '/' || pathname.startsWith('/movel') ? 'movel.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = normalize(join(staticRoot, rel));
    if (!file.startsWith(staticRoot + sep) || !MIME[extname(file)]) throw new AppError(404, 'Não encontrado');
    let data: Buffer;
    try {
      data = await readFile(file);
    } catch {
      throw new AppError(404, 'Não encontrado');
    }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)],
      'Cache-Control': rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' wss:; style-src 'self' 'unsafe-inline'",
    });
    res.end(data);
  }

  const realtime = createRealtime(server, {
    lan: () => true,
    secure: true,
    verifyDevice: (t) => createDeviceStore(getDb(), now).authenticate(t),
  });
  const off = onChange((topics) => realtime.changed(...topics));

  return {
    server,
    close: () => {
      off();
      realtime.close();
      server.close();
    },
  };
}

/** Sobe na porta configurada, em todas as interfaces (a checagem de IP privado fica no handler). */
export function listenLan(server: Server, port: number): Promise<number> {
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '0.0.0.0', () => ok((server.address() as { port: number }).port));
  });
}
