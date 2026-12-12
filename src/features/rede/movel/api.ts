// Cliente da API da rede local para o celular. O token do aparelho fica no localStorage
// (só deste site, só HTTPS); o login do usuário vai em cookie HttpOnly.
const TOKEN_KEY = 'marketpdv:movel:token';
const QUEUE_KEY = 'marketpdv:movel:fila';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch('/lan/api/' + path, {
      method,
      credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { 'x-device-token': token } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Sem conexão com o caixa. Confira o Wi-Fi da loja.');
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Erro ' + res.status);
  return data as T;
}

export interface Me {
  device: { id: string; name: string; role: 'caixa' | 'movel' };
  user: { id: string; name: string; effectivePermissions: string[] } | null;
}
export interface Lookup {
  id: string;
  name: string;
  price: number;
  unit: 'un' | 'kg' | 'L';
  stockMilli: number | null;
  minMilli: number | null;
  low: boolean;
}

export const api = {
  pair: (code: string, pin: string) => call<{ ok: true; token: string; role: string }>('POST', 'parear', { code, pin }),
  me: () => call<Me>('GET', 'eu'),
  login: (username: string, password: string) => call<{ user: Me['user'] }>('POST', 'login', { username, password }),
  logout: () => call('POST', 'logout', {}),
  lookup: (code: string) => call<Lookup | null>('GET', 'consulta?codigo=' + encodeURIComponent(code)),
  command: <R>(action: string, data: unknown, commandId: string = crypto.randomUUID()) =>
    call<{ result: R; replayed: boolean }>('POST', 'command', { commandId, action, data }),
};

/**
 * Fila de contagens: se o Wi-Fi cair no meio do corredor, a contagem fica guardada e é reenviada
 * depois com o MESMO commandId, então o servidor nunca conta duas vezes.
 */
export interface Pending {
  commandId: string;
  action: string;
  data: unknown;
}
export const queue = {
  all: (): Pending[] => JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]'),
  push(p: Pending) {
    localStorage.setItem(QUEUE_KEY, JSON.stringify([...queue.all(), p]));
  },
  async flush(): Promise<number> {
    let sent = 0;
    for (const p of queue.all()) {
      try {
        await api.command(p.action, p.data, p.commandId);
      } catch (e) {
        // Nunca descartar contagem rejeitada. Mantém a fila para conferência/reenvio.
        if ((e as ApiError).status === 0) break;
        throw e;
      }
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.all().filter((x) => x.commandId !== p.commandId)));
      sent++;
    }
    return sent;
  },
};

export const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const qty = (m: number, unit = 'un') => (m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) + ' ' + unit;
