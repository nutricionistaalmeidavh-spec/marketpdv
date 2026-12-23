// Ponte com o app do dono. O PDV sempre inicia a conversa: nenhuma porta fica aberta na loja.
// Sem internet nada se perde: o que mudou é comparado com o que a nuvem já confirmou e vai na próxima vez.
import { createHash } from 'node:crypto';
import { getSetting, setSetting, transaction, type Db } from '../../db.ts';
import { AppError, check } from '../../errors.ts';
import { onChange } from '../rede/events.ts';
import { snapshot } from './retrato.ts';
import { applyField, forgetCloudInfo, saveCloudInfo } from '../servicos/campo.ts';
import { emitChange } from '../rede/events.ts';
import { pendingApprovals } from '../../approvals.ts';
import { downloadPhotos } from './fotos.ts';
import { applyRequest, markDelivered, pendingReplies, type Request } from './pedidos.ts';

export interface Link { url: string; token: string; since: number; /** A nuvem recusou a chave: precisa ligar de novo. */ rejected?: boolean }
const KEY = 'cloud.link', MIN = 60_000;
const BATCH_BYTES = 150_000, BATCH_ITEMS = 15;
type Send = typeof fetch;
export interface BridgeStatus { linked: boolean; url: string; since: number; lastSent: number | null; error: string }

/** Alguém está parado no caixa esperando o dono responder: conversa já com a nuvem. */
export const nudgeBridge = () => wake();
export const cloudLink = (db: Db) => getSetting<Link | null>(db, KEY, null);
let status: { lastSent: number | null; error: string } = { lastSent: null, error: '' }, wake = () => {};
export function bridgeStatus(db: Db): BridgeStatus {
  const l = cloudLink(db);
  return { linked: !!l, url: l?.url ?? '', since: l?.since ?? 0, lastSent: l ? status.lastSent : null, error: l?.rejected ? 'O app não reconhece mais este PDV. Desligue aqui, gere um código novo no app e ligue de novo.' : status.error };
}

export function cleanUrl(v: unknown): string {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(String(v).trim()) ? String(v).trim() : 'https://' + String(v).trim()); } catch { throw new AppError(400, 'Endereço inválido. Copie do app do dono'); }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  check(u.protocol === 'https:' || local, 'O endereço precisa começar com https://');
  check(!u.username && !u.password, 'Endereço inválido');
  return u.origin;
}
async function call(send: Send, url: string, body: unknown, token?: string): Promise<{ status: number; body: any }> {
  let r: Response;
  try { r = await send(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }); }
  catch { throw new AppError(502, 'Sem conexão com o app do dono. Confira a internet e o endereço'); }
  return { status: r.status, body: await r.json().catch(() => null) };
}

export async function connect(db: Db, input: { url: unknown; code: unknown; store: string }, send: Send = fetch, now = Date.now()): Promise<void> {
  const url = cleanUrl(input.url), code = String(input.code ?? '').trim();
  check(code.length >= 6 && code.length <= 40, 'Informe o código gerado no app');
  const r = await call(send, url + '/api/pdv/ativar', { codigo: code, loja: input.store.slice(0, 80) });
  if (r.status !== 201 || typeof r.body?.token !== 'string') throw new AppError(400, typeof r.body?.erro === 'string' ? r.body.erro : 'Este endereço não é do app do dono, ou ele precisa ser atualizado');
  transaction(db, () => { setSetting(db, KEY, { url, token: r.body.token, since: now } satisfies Link); db.exec('DELETE FROM cloud_sent'); forgetCloudInfo(db); });
  status = { lastSent: null, error: '' };
  wake();
}
/** Desliga aqui mesmo sem internet; avisar a nuvem é uma cortesia. */
export async function disconnect(db: Db, send: Send = fetch): Promise<void> {
  const l = cloudLink(db);
  setSetting(db, KEY, null); db.exec('DELETE FROM cloud_sent'); forgetCloudInfo(db);
  status = { lastSent: null, error: '' };
  if (l && !l.rejected) await call(send, l.url + '/api/pdv/desligar', {}, l.token).catch(() => {});
}

/** Envia o que mudou desde a última confirmação. Devolve quantos assuntos foram. */
export async function push(db: Db, months: number, send: Send = fetch, now = Date.now()): Promise<number> {
  const link = cloudLink(db);
  if (!link || link.rejected) return 0;
  const docs = await snapshot(db, now, months);
  if (!db.isOpen || cloudLink(db)?.token !== link.token) return 0;
  const sent = new Map((db.prepare('SELECT key,version,hash FROM cloud_sent').all() as { key: string; version: number; hash: string }[]).map((r) => [r.key, r]));
  const changed = Object.entries(docs).map(([key, data]) => { const json = JSON.stringify(data); return { key, data, size: json.length, hash: createHash('sha256').update(json).digest('base64url') }; }).filter((d) => sent.get(d.key)?.hash !== d.hash);
  const batches: (typeof changed)[] = [[]];
  let size = 0;
  for (const d of changed) { if (batches.at(-1)!.length && (size + d.size > BATCH_BYTES || batches.at(-1)!.length >= BATCH_ITEMS)) { batches.push([]); size = 0; } batches.at(-1)!.push(d); size += d.size; }
  // O primeiro lote vai mesmo vazio: é o sinal de que a loja está no ar.
  for (const batch of batches) {
    const items = batch.map((d) => ({ ...d, version: Math.max(now, (sent.get(d.key)?.version ?? 0) + 1) }));
    const r = await call(send, link.url + '/api/pdv/enviar', { itens: items.map((d) => ({ chave: d.key, versao: d.version, dados: d.data })) }, link.token);
    if (!db.isOpen || cloudLink(db)?.token !== link.token) return 0;
    if (r.status === 401) { setSetting(db, KEY, { ...link, rejected: true }); return 0; }
    if (r.status !== 200) throw new AppError(502, typeof r.body?.erro === 'string' ? r.body.erro : 'O app do dono não respondeu como esperado');
    transaction(db, () => { const up = db.prepare('INSERT INTO cloud_sent(key,version,hash,sent_at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET version=excluded.version,hash=excluded.hash,sent_at=excluded.sent_at'); for (const d of items) up.run(d.key, d.version, d.hash, now); });
  }
  return changed.length;
}

/** Busca o que o dono pediu, aplica e responde. Devolve quantos pedidos novos foram tratados. */
export async function pull(db: Db, send: Send = fetch, now = Date.now()): Promise<number> {
  let total = 0, seen: { os: string; seq: number }[] = [], news = false;
  for (let i = 0; i < 5; i++) {
    const link = cloudLink(db);
    if (!link || link.rejected) return total;
    const replies = pendingReplies(db), r = await call(send, link.url + '/api/pdv/pedidos', { respostas: replies, vistos: seen }, link.token);
    if (!db.isOpen || cloudLink(db)?.token !== link.token) return total;
    if (r.status === 401) { setSetting(db, KEY, { ...link, rejected: true }); return total; }
    if (r.status !== 200 || !Array.isArray(r.body?.pedidos)) throw new AppError(502, 'O app do dono não respondeu como esperado');
    if (replies.length) markDelivered(db, replies.map((x) => x.id), now);
    const list = (r.body.pedidos as Request[]).filter((p) => typeof p?.id === 'string' && p.id.length <= 64);
    const info = saveCloudInfo(db, r.body), field = (Array.isArray(r.body.campo) ? r.body.campo : []).filter((x: any) => typeof x?.os === 'string' && Number.isSafeInteger(x.seq));
    for (const p of list) applyRequest(db, p, now);
    let changed = info;
    // Confirma também a OS que a loja não tem mais; senão ela voltaria para sempre.
    for (const x of field) changed = applyField(db, x, now) || changed;
    seen = field.map((x: any) => ({ os: x.os, seq: x.seq }));
    if (changed) { news = true; emitChange('vendas'); }
    total += list.length + (changed ? 1 : 0);
    if (!list.length && !field.length) break;
  }
  if (news || total) await downloadPhotos(db, cloudLink(db), send).catch(() => {});
  return total;
}

/** Depois de uma mudança, envia em até 1 minuto; parado, a cada 5 minutos; sem internet, tenta de novo com intervalo maior. Pedidos do dono são buscados a cada 30 segundos. */
export function createBridge(opts: { db: () => Db; send?: Send; now?: () => number; every?: number }) {
  const now = opts.now ?? Date.now;
  let dirty = true, busy = false, last = 0, asked = 0, full = 0, fails = 0, askFails = 0, token = '';
  const tick = async () => {
    const db = opts.db();
    if (busy || !db.isOpen) return;
    const link = cloudLink(db), t = now();
    if (!link || link.rejected) return;
    if (link.token !== token) { token = link.token; last = 0; asked = 0; full = 0; fails = 0; askFails = 0; dirty = true; }
    if (t - asked >= (askFails ? Math.min(10 * MIN, MIN * 2 ** (askFails - 1)) : pendingApprovals(db, t).length ? 5000 : 30_000)) {
      busy = true; asked = t;
      try { if (await pull(db, opts.send, t)) { dirty = true; last = 0; } askFails = 0; } // o dono vê o resultado sem esperar o próximo envio
      catch (e) { askFails++; status = { ...status, error: (e as Error).message }; }
      busy = false;
      if (cloudLink(db)?.rejected) return;
    }
    const gap = fails ? Math.min(10 * MIN, MIN * 2 ** (fails - 1)) : dirty ? 40_000 : 5 * MIN;
    if (t - last < gap) return;
    busy = true; last = t;
    const was = dirty, months = t - full > 24 * 60 * MIN ? 12 : was ? 1 : 2;
    dirty = false;
    try { await push(db, months, opts.send, t); if (months === 12) full = t; fails = 0; status = { lastSent: now(), error: '' }; }
    catch (e) { dirty = dirty || was; fails++; status = { ...status, error: (e as Error).message }; }
    finally { busy = false; }
  };
  const off = onChange(() => { dirty = true; }), timer = setInterval(() => void tick(), opts.every ?? 5000);
  timer.unref();
  wake = () => { last = 0; asked = 0; fails = 0; askFails = 0; void tick(); };
  return { tick, stop: () => { off(); clearInterval(timer); wake = () => {}; } };
}
