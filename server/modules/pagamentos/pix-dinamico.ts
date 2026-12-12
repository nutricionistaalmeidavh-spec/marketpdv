import { createHash, timingSafeEqual } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { buildDynamicPix, buildStaticPix, formatAmount, normalizePixConfig, parseBrCode, type PixConfig } from './pix.ts';

/**
 * Pix com QR dinâmico via PSP que segue a API Pix do Banco Central (/v2/cob).
 * Integração OPCIONAL: sem PSP configurado (ou PSP fora do ar), a venda cai no Pix estático
 * com confirmação manual, e o caixa nunca para.
 */

export type ChargeStatus = 'ATIVA' | 'CONCLUIDA' | 'REMOVIDA_PELO_USUARIO_RECEBEDOR' | 'REMOVIDA_PELO_PSP';

export interface GatewayCharge {
  txid: string;
  status: ChargeStatus;
  location: string;
  pixCopiaECola?: string;
  paidCents?: number;
  endToEndId?: string;
}

export interface PixGateway {
  readonly name: string;
  create(input: { txid: string; amountCents: number; expiresInSec: number; key: string; description?: string }): Promise<GatewayCharge>;
  get(txid: string): Promise<GatewayCharge>;
}

/** txid determinístico por venda: refazer a chamada (rede caiu) não cria cobrança duplicada. */
export function txidForSale(saleId: string, attempt = 0): string {
  const h = createHash('sha256').update(`marketpdv:${saleId}:${attempt}`).digest('base64url').replace(/[^A-Za-z0-9]/g, '');
  return ('MP' + h).slice(0, 32).padEnd(26, '0');
}

export type PixCharge =
  | { mode: 'dinamico'; saleId: string; txid: string; amountCents: number; payload: string; expiresAt: number; status: 'pendente' | 'pago' | 'expirado' | 'cancelado'; endToEndId?: string; paidAt?: number }
  | { mode: 'estatico'; saleId: string; txid: string; amountCents: number; payload: string; status: 'pendente' | 'pago'; reason: string };

export interface PixWebhookItem {
  endToEndId: string;
  txid: string;
  valor: string; // "12.34"
  horario?: string;
}

export function parseValor(v: unknown): number {
  if (typeof v !== 'string' || !/^\d{1,12}\.\d{2}$/.test(v)) throw new Error('Valor do Pix inválido');
  const [r, c] = v.split('.');
  return Number(r) * 100 + Number(c);
}

export function createPixCharges(opts: {
  config: PixConfig;
  gateway: PixGateway | null;
  now?: () => number;
  expiresInSec?: number;
  onPaid?: (c: PixCharge) => void;
}) {
  const now = opts.now ?? Date.now;
  const ttl = opts.expiresInSec ?? 600;
  const config = normalizePixConfig(opts.config);
  const bySale = new Map<string, PixCharge>();
  const byTxid = new Map<string, PixCharge>();
  const seenE2e = new Set<string>();

  const remember = (c: PixCharge) => {
    bySale.set(c.saleId, c);
    byTxid.set(c.txid, c);
    return c;
  };

  const markPaid = (c: PixCharge, paid: number, e2e?: string) => {
    if (c.status === 'pago') return c;
    if (paid !== c.amountCents) throw new Error('Valor pago difere do valor da cobrança; confira no extrato');
    c.status = 'pago';
    if (c.mode === 'dinamico') {
      c.endToEndId = e2e;
      c.paidAt = now();
    }
    opts.onPaid?.(c);
    return c;
  };

  return {
    /** Gera o QR da venda. Idempotente por saleId enquanto a cobrança estiver pendente. */
    async create(saleId: string, amountCents: number): Promise<PixCharge> {
      formatAmount(amountCents);
      const prev = bySale.get(saleId);
      if (prev && prev.status === 'pendente' && prev.amountCents === amountCents && (prev.mode === 'estatico' || prev.expiresAt > now()))
        return prev;
      const attempt = prev ? Number(prev.txid === txidForSale(saleId) ? 1 : 2) : 0;
      const txid = txidForSale(saleId, attempt);
      if (!opts.gateway) return remember(staticCharge(saleId, amountCents, 'Pix dinâmico não configurado'));
      try {
        const g = await opts.gateway.create({ txid, amountCents, expiresInSec: ttl, key: config.key, description: `Venda ${saleId}`.slice(0, 140) });
        const payload = g.pixCopiaECola ?? buildDynamicPix(g.location, config.name, config.city);
        parseBrCode(payload); // não exibe QR corrompido
        return remember({ mode: 'dinamico', saleId, txid: g.txid, amountCents, payload, expiresAt: now() + ttl * 1000, status: 'pendente' });
      } catch (e) {
        return remember(staticCharge(saleId, amountCents, `PSP indisponível (${(e as Error).message}); confirme manualmente`));
      }
    },
    /** Webhook do PSP. Ignora txid desconhecido e repetição do mesmo endToEndId. */
    webhook(items: PixWebhookItem[]): PixCharge[] {
      const paid: PixCharge[] = [];
      for (const it of items ?? []) {
        if (!it || typeof it.endToEndId !== 'string' || seenE2e.has(it.endToEndId)) continue;
        const c = byTxid.get(it.txid);
        if (!c || c.mode !== 'dinamico') continue;
        seenE2e.add(it.endToEndId);
        paid.push(markPaid(c, parseValor(it.valor), it.endToEndId));
      }
      return paid;
    },
    /** Consulta no PSP (quando o webhook não chega: rede da loja sem IP público, por exemplo). */
    async poll(saleId: string): Promise<PixCharge | null> {
      const c = bySale.get(saleId);
      if (!c || c.mode !== 'dinamico' || c.status !== 'pendente' || !opts.gateway) return c ?? null;
      const g = await opts.gateway.get(c.txid);
      if (g.status === 'CONCLUIDA') return markPaid(c, g.paidCents ?? -1, g.endToEndId);
      if (g.status.startsWith('REMOVIDA')) c.status = 'cancelado';
      else if (c.expiresAt <= now()) c.status = 'expirado';
      return c;
    },
    /** Pix estático: o operador confere no app do banco e confirma. Fica na auditoria. */
    confirmManual(saleId: string): PixCharge {
      const c = bySale.get(saleId);
      if (!c || c.mode !== 'estatico') throw new Error('Só Pix estático tem confirmação manual');
      return markPaid(c, c.amountCents);
    },
    get(saleId: string) {
      return bySale.get(saleId) ?? null;
    },
  };

  function staticCharge(saleId: string, amountCents: number, reason: string): PixCharge {
    const txid = txidForSale(saleId).slice(0, 25);
    return { mode: 'estatico', saleId, txid, amountCents, payload: buildStaticPix(config, amountCents, txid), status: 'pendente', reason };
  }
}

/** Confere o segredo do webhook (o PSP chama a URL com ?hmac=... ou header combinado no cadastro). */
export function webhookSecretOk(received: unknown, expected: string): boolean {
  if (typeof received !== 'string' || !expected) return false;
  const a = createHash('sha256').update(received).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export type HttpCall = (req: { method: string; path: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; body: string }>;

/** Transporte HTTPS com mTLS (exigido pela API Pix dos bancos). */
export function mtlsHttp(baseUrl: string, tls: { cert: string; key: string; ca?: string }): HttpCall {
  const u = new URL(baseUrl);
  if (u.protocol !== 'https:') throw new Error('PSP precisa de HTTPS');
  return (r) =>
    new Promise((resolve, reject) => {
      const req = httpsRequest(
        { host: u.hostname, port: u.port || 443, method: r.method, path: u.pathname.replace(/\/$/, '') + r.path, headers: r.headers, cert: tls.cert, key: tls.key, ca: tls.ca, timeout: 15_000, minVersion: 'TLSv1.2' },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (d) => {
            data += d;
            if (data.length > 1_000_000) req.destroy(new Error('Resposta grande demais'));
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
        },
      );
      req.on('timeout', () => req.destroy(new Error('Tempo esgotado')));
      req.on('error', reject);
      if (r.body) req.write(r.body);
      req.end();
    });
}

/**
 * Adaptador genérico da API Pix do Banco Central (OAuth2 client_credentials + /v2/cob).
 * Cada banco/PSP tem URL e cadastro próprios; precisa de homologação com conta real ([H]).
 */
export function createBcbPixGateway(o: { http: HttpCall; clientId: string; clientSecret: string; now?: () => number; name?: string }): PixGateway {
  const now = o.now ?? Date.now;
  let token: { value: string; until: number } | null = null;
  const json = (s: string) => {
    try {
      return JSON.parse(s);
    } catch {
      throw new Error('Resposta do PSP não é JSON');
    }
  };
  async function auth() {
    if (token && token.until > now() + 30_000) return token.value;
    const basic = Buffer.from(`${o.clientId}:${o.clientSecret}`).toString('base64');
    const r = await o.http({ method: 'POST', path: '/oauth/token', headers: { authorization: `Basic ${basic}`, 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials' }) });
    if (r.status !== 200) throw new Error(`Autenticação no PSP falhou (${r.status})`);
    const b = json(r.body);
    if (typeof b.access_token !== 'string') throw new Error('PSP não devolveu token');
    token = { value: b.access_token, until: now() + (Number(b.expires_in) || 300) * 1000 };
    return token.value;
  }
  const toCharge = (b: Record<string, any>): GatewayCharge => {
    const pago = Array.isArray(b.pix) && b.pix[0] ? b.pix[0] : null;
    return {
      txid: String(b.txid),
      status: b.status as ChargeStatus,
      location: String(b.loc?.location ?? b.location ?? ''),
      pixCopiaECola: typeof b.pixCopiaECola === 'string' ? b.pixCopiaECola : undefined,
      paidCents: pago ? parseValor(pago.valor) : undefined,
      endToEndId: pago?.endToEndId,
    };
  };
  return {
    name: o.name ?? 'API Pix (BCB)',
    async create(i) {
      if (!/^[A-Za-z0-9]{26,35}$/.test(i.txid)) throw new Error('txid inválido');
      const r = await o.http({
        method: 'PUT',
        path: `/v2/cob/${i.txid}`,
        headers: { authorization: `Bearer ${await auth()}`, 'content-type': 'application/json' },
        body: JSON.stringify({ calendario: { expiracao: i.expiresInSec }, valor: { original: formatAmount(i.amountCents) }, chave: i.key, solicitacaoPagador: i.description }),
      });
      if (r.status !== 200 && r.status !== 201) throw new Error(`PSP recusou a cobrança (${r.status})`);
      return toCharge(json(r.body));
    },
    async get(txid) {
      const r = await o.http({ method: 'GET', path: `/v2/cob/${txid}`, headers: { authorization: `Bearer ${await auth()}` } });
      if (r.status !== 200) throw new Error(`Consulta no PSP falhou (${r.status})`);
      return toCharge(json(r.body));
    },
  };
}
