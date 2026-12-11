// Cliente da API local. Toda escrita vai por `command`, com commandId gerado aqui: se a rede
// falhar no meio, reenviar com o MESMO id é seguro (o servidor devolve o resultado já gravado).
export class ApiError extends Error {
  readonly status: number;
  readonly data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
  /** O servidor pediu aprovação de outro usuário (ex.: desconto do caixa). */
  get needsApproval(): boolean {
    return this.status === 403 && this.data.approval === true;
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Servidor local indisponível');
  }
  // Sem servidor local, o Vite devolve o index.html: trata como indisponível.
  if (!/application\/json/.test(res.headers.get('content-type') ?? '')) throw new ApiError(0, 'Servidor local indisponível');
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? 'Erro ' + res.status), data);
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
};

export const newCommandId = (): string => crypto.randomUUID();

export async function command<R>(action: string, data: unknown, commandId = newCommandId()): Promise<R> {
  const out = await api.post<{ result: R }>('/api/command', { commandId, action, data });
  return out.result;
}

export interface SessionUser {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'manager' | 'cashier';
  effectivePermissions: string[];
}
