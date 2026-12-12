import {cachedReads,CACHE_PATHS,invalidateReads} from './read-cache.ts';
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

export const isLanCash=()=>location.pathname==='/caixa'&&location.protocol==='https:';
export const lanToken=()=>localStorage.getItem('marketpdv:movel:token');
async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const lan=isLanCash();
  const authStatus=lan&&path==='/api/auth/status';
  if(lan){
    if(!lanToken()){location.assign('/');throw new ApiError(401,'Pareie o caixa primeiro');}
    const mapping:Record<string,string>={'/api/auth/status':'/lan/api/eu','/api/auth/login':'/lan/api/login','/api/auth/logout':'/lan/api/logout','/api/command':'/lan/api/command'};
    path=mapping[path]??'/lan/api/caixa/'+path.slice('/api/'.length);
  }
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {...(body!==undefined?{'content-type':'application/json'}:{}),...(lan?{'x-device-token':lanToken()!}:{})},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Servidor local indisponível');
  }
  // Sem servidor local, o Vite devolve o index.html: trata como indisponível.
  if (!/application\/json/.test(res.headers.get('content-type') ?? '')) throw new ApiError(0, 'Servidor local indisponível');
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if(lan&&res.status===401&&authStatus){localStorage.removeItem('marketpdv:movel:token');location.assign('/');}
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? 'Erro ' + res.status), data);
  if(authStatus){
    const d=data as unknown as {device:{role:string},user:SessionUser|null};
    if(d.device.role!=='caixa'){location.assign('/');throw new ApiError(403,'Dispositivo não é um caixa');}
    if(d.user)d.user.effectivePermissions=d.user.effectivePermissions.filter(x=>!['users','settings','backup'].includes(x));
    return {setup:false,user:d.user} as T;
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  cached: <T>(path:string)=>CACHE_PATHS.has(path)?cachedReads.get<T>(path,()=>request<T>('GET',path)):request<T>('GET',path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
};

export const newCommandId = (): string => crypto.randomUUID();

export async function command<R>(action: string, data: unknown, commandId = newCommandId()): Promise<R> {
  if(action.startsWith('product.')||action.startsWith('promotion.'))invalidateReads(['produtos','precos']);
  const out = await api.post<{ result: R }>('/api/command', { commandId, action, data });
  if(action.startsWith('product.')||action.startsWith('promotion.'))invalidateReads(['produtos','precos']);
  return out.result;
}

export interface SessionUser {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'manager' | 'cashier';
  effectivePermissions: string[];
}
