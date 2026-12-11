// Registro de rotas de leitura. Fica fora de http.ts para que módulos de comandos e de rotas
// possam registrar sem import circular. Escritas de negócio devem ser comandos, não rotas.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Db } from './db.ts';
import type { User } from './auth.ts';
import type { Permission } from './permissions.ts';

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

export const findRoute = (method: string, path: string) => routes.get(method + ' ' + path);
