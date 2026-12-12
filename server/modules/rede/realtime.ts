import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { Device, DeviceRole } from './devices.ts';
import { loopbackAddress, loopbackHost, privateAddress } from './network.ts';

/**
 * Tópicos que mudam o que outro caixa ou celular mostra. O cliente recebe só o aviso
 * ("mudou estoque na revisão 42") e busca o dado pela API, com a própria credencial.
 * Assim nenhum dado de venda trafega pelo canal de broadcast.
 */
export type Topic = 'produtos' | 'estoque' | 'precos' | 'caixas' | 'vendas' | 'dispositivos' | 'clientes' | 'configuracoes' | 'financeiro' | 'compras';

export type ServerMessage =
  | { type: 'ready'; revision: number }
  | { type: 'changed'; revision: number; topics: Topic[] }
  | { type: 'heartbeat'; revision: number };

const PATHS: Record<string, DeviceRole> = { '/ws/caixa': 'caixa', '/ws/movel': 'movel' };

export interface RealtimeOptions {
  initialRevision?: number;
  /** LAN ligada? Sem LAN, só a própria máquina conecta. */
  lan: () => boolean;
  /** Servidor está em HTTPS? Na LAN só aceitamos WSS. */
  secure: boolean;
  /** Valida o token de um dispositivo; deve refletir revogação na hora. */
  verifyDevice: (token: string) => Device | null;
  /** Sessão local (operador logado na própria máquina). */
  authorizeLocal?: (req: IncomingMessage) => boolean;
  heartbeatMs?: number;
  maxClients?: number;
}

type Client = WebSocket & { alive?: boolean; authorized?: boolean; verify?: () => boolean };

function reject(socket: Duplex, status = 403) {
  const text = status === 503 ? 'Service Unavailable' : 'Forbidden';
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function createRealtime(server: Server, opts: RealtimeOptions) {
  let revision = opts.initialRevision ?? 0;
  const maxClients = opts.maxClients ?? 128;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

  const send = (ws: Client, msg: ServerMessage) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    // Cliente lento não segura memória do servidor: derruba e ele reconecta.
    if (ws.bufferedAmount > 65_536) return ws.terminate();
    ws.send(JSON.stringify(msg), (err) => err && ws.terminate());
  };
  const ready = (ws: Client) => {
    ws.authorized = true;
    send(ws, { type: 'ready', revision });
  };

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    const role = PATHS[req.url ?? ''];
    const addr = req.socket.remoteAddress;
    const local = loopbackAddress(addr) && loopbackHost(req.headers.host);
    const origin = (opts.secure ? 'https://' : 'http://') + req.headers.host;
    if (!role || req.headers.origin !== origin) return reject(socket);
    if (!local && !(opts.lan() && opts.secure && privateAddress(addr))) return reject(socket);
    if (wss.clients.size >= maxClients) return reject(socket, 503);
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, role, local));
  };
  server.on('upgrade', onUpgrade);

  wss.on('connection', (ws: Client, req: IncomingMessage, role: DeviceRole, local: boolean) => {
    ws.alive = true;
    ws.authorized = false;
    ws.on('error', () => ws.terminate());
    ws.on('pong', () => (ws.alive = true));
    // Caixa principal logado na própria máquina entra direto.
    if (local && role === 'caixa' && opts.authorizeLocal?.(req)) {
      ws.verify = () => !!opts.authorizeLocal?.(req);
      return ready(ws);
    }
    const timeout = setTimeout(() => !ws.authorized && ws.close(1008, 'Authentication required'), 5000);
    timeout.unref();
    ws.on('close', () => clearTimeout(timeout));
    ws.on('message', (raw, binary) => {
      if (ws.authorized || binary) return ws.close(1008, 'Unexpected message');
      let msg: { type?: unknown; token?: unknown } | null = null;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        /* cai no erro abaixo */
      }
      const token = msg?.type === 'auth' && typeof msg.token === 'string' ? msg.token : null;
      const device = token ? opts.verifyDevice(token) : null;
      if (!device || device.role !== role) return ws.close(1008, 'Invalid credential');
      ws.verify = () => opts.verifyDevice(token!)?.role === role;
      clearTimeout(timeout);
      ready(ws);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients as Set<Client>) {
      if (ws.verify && !ws.verify()) {
        ws.close(1008, 'Credential revoked');
        continue;
      }
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
      if (ws.authorized) send(ws, { type: 'heartbeat', revision });
    }
  }, opts.heartbeatMs ?? 15_000);
  heartbeat.unref();

  return {
    get revision() {
      return revision;
    },
    get clients() {
      return wss.clients.size;
    },
    /** Chamar depois que a transação gravou. */
    changed(...topics: Topic[]) {
      revision++;
      const msg: ServerMessage = { type: 'changed', revision, topics };
      for (const ws of wss.clients as Set<Client>) {
        if (!ws.authorized) continue;
        if (ws.verify && !ws.verify()) ws.close(1008, 'Credential revoked');
        else send(ws, msg);
      }
      return revision;
    },
    close() {
      clearInterval(heartbeat);
      server.off('upgrade', onUpgrade);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
export type Realtime = ReturnType<typeof createRealtime>;
