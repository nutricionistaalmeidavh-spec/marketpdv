/**
 * Cliente WebSocket com reconexão (backoff exponencial com jitter) para caixas e celulares.
 * O servidor só avisa "mudou X na revisão N"; quem decide o que recarregar é o app.
 * Se a revisão pular (ficou offline e perdeu avisos), pede recarga completa.
 */
export type Topic = 'produtos' | 'estoque' | 'precos' | 'caixas' | 'vendas' | 'dispositivos' | 'clientes' | 'configuracoes' | 'financeiro' | 'compras';
export type Status = 'conectando' | 'online' | 'offline' | 'revogado';

export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface RealtimeClientOptions {
  url: string;
  /** Token do dispositivo; ausente no caixa principal, que usa a sessão local. */
  token?: string | null;
  onChange: (topics: Topic[] | 'tudo', revision: number) => void;
  onStatus?: (s: Status) => void;
  createSocket?: (url: string) => SocketLike;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  random?: () => number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export function backoffDelay(attempt: number, base = 500, max = 15_000, random = Math.random): number {
  const exp = Math.min(max, base * 2 ** Math.min(attempt, 10));
  // "Full jitter" pela metade: evita todos os caixas reconectarem no mesmo instante.
  return Math.round(exp / 2 + random() * (exp / 2));
}

export function connectRealtime(o: RealtimeClientOptions) {
  const create = o.createSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const setT = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let attempt = 0;
  let revision: number | null = null;
  let ws: SocketLike | null = null;
  let timer: unknown = null;
  let stopped = false;
  let status: Status = 'conectando';
  const setStatus = (s: Status) => {
    if (s !== status) {
      status = s;
      o.onStatus?.(s);
    }
  };

  const open = () => {
    if (stopped) return;
    setStatus(attempt === 0 ? 'conectando' : status);
    ws = create(o.url);
    ws.onopen = () => {
      if (o.token) ws?.send(JSON.stringify({ type: 'auth', token: o.token }));
    };
    ws.onmessage = (ev) => {
      let msg: { type?: string; revision?: number; topics?: Topic[] };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (typeof msg.revision !== 'number') return;
      if (msg.type === 'ready') {
        attempt = 0;
        setStatus('online');
        // Primeira conexão ou reconexão: não sabemos o que perdemos.
        if (revision !== msg.revision) o.onChange('tudo', msg.revision);
        revision = msg.revision;
      } else if (msg.type === 'changed') {
        const gap = revision != null && msg.revision !== revision + 1;
        o.onChange(gap ? 'tudo' : (msg.topics ?? []), msg.revision);
        revision = msg.revision;
      } else if (msg.type === 'heartbeat' && revision != null && msg.revision !== revision) {
        o.onChange('tudo', msg.revision);
        revision = msg.revision;
      }
    };
    ws.onerror = () => {};
    ws.onclose = (ev) => {
      ws = null;
      if (stopped) return;
      // 1008 = credencial recusada/revogada: insistir não adianta, precisa parear de novo.
      if (ev.code === 1008 && /revoked|credential/i.test(ev.reason ?? '')) {
        setStatus('revogado');
        return;
      }
      setStatus('offline');
      timer = setT(open, backoffDelay(attempt++, o.baseDelayMs, o.maxDelayMs, o.random));
    };
  };
  open();

  return {
    get status() {
      return status;
    },
    get revision() {
      return revision;
    },
    /** Rede voltou (evento "online" do navegador): tenta já, sem esperar o backoff. */
    retryNow() {
      if (stopped || ws) return;
      if (timer) clearT(timer);
      attempt = 0;
      open();
    },
    stop() {
      stopped = true;
      if (timer) clearT(timer);
      ws?.close(1000, 'bye');
    },
  };
}
