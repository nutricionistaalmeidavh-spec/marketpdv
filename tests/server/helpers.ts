import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { openDb, type Db } from '../../server/db.ts';
import { createLocalServer, listen } from '../../server/http.ts';
import { insertUser, type User } from '../../server/auth.ts';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';

export const PASS = 'senha-forte-123';

export function freshDb(): Db {
  return openDb(':memory:');
}

export function makeUser(db: Db, username: string, role: 'admin' | 'manager' | 'cashier'): User {
  return insertUser(db, { username, name: username.toUpperCase(), password: PASS, role });
}

export const cmd = (action: string, data?: unknown, commandId = randomUUID()) => ({ commandId, action, data });

/** Sobe o servidor numa porta livre e devolve um cliente com cookie de sessão. */
export async function startServer(db: Db = freshDb()) {
  const server = createLocalServer({ db });
  const port = await listen(server, 0);
  const base = `http://127.0.0.1:${port}`;
  const client = () => {
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await fetch(base + path, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(cookie ? { cookie } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, body: (await res.json()) as any };
    };
    return {
      get: (path: string) => call('GET', path),
      post: (path: string, body: unknown = {}, headers?: Record<string, string>) => call('POST', path, body, headers),
      get cookie() {
        return cookie;
      },
    };
  };
  return { db, server, port: (server.address() as AddressInfo).port, client, close: () => new Promise((r) => server.close(r)) };
}

/** Abre o turno de caixa do operador (P1: vender exige caixa aberto). */
export function openCash(db: Db, u: User, opening = 0): void {
  // import dinâmico evitado: o registro de comandos já foi carregado por quem chama.
  executeCommand(db, u, cmd('cash.open', { opening }));
}
