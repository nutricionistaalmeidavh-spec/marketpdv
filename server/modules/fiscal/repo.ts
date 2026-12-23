// Notas fiscais no banco: cadastro de imposto, criação a partir da venda, histórico e XML.
import { randomInt, randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { getSetting, nextNumber, setSetting, type Db } from '../../db.ts';
import { check } from '../../errors.ts';
import { DEFAULT_FISCAL, docValid, KIND_LABEL, planNotes, validateRecipient, type CertInfo, type FiscalDoc, type FiscalKind, type FiscalSettings, type FiscalStatus, type NotePart, type ProductTax, type Recipient, type SaleFiscal, type SoldItem, type TaxProfile } from '../../../src/features/fiscal/fiscal.ts';
import type { NoteDoc, NoteRef } from './nota.ts';

type Row = Record<string, any>;
export const fiscalSettings = (db: Db): FiscalSettings => ({ ...DEFAULT_FISCAL, ...getSetting<Partial<FiscalSettings>>(db, 'fiscal', {}) });
export const certInfo = (db: Db): CertInfo | null => { const c = getSetting<(CertInfo & { pass: string }) | null>(db, 'fiscal.cert', null); return c ? { cnpj: c.cnpj, name: c.name, until: c.until } : null; };
export const listProfiles = (db: Db): TaxProfile[] => (db.prepare('SELECT data FROM fiscal_profiles ORDER BY kind, name COLLATE NOCASE').all() as Row[]).map((r) => JSON.parse(r.data));
export const productTaxes = (db: Db, ids?: readonly string[]): ProductTax[] => (db.prepare(`SELECT product_id, profile_id, ncm, cest FROM product_tax${ids ? ' WHERE product_id IN (SELECT value FROM json_each(?))' : ''}`).all(...(ids ? [JSON.stringify(ids)] : [])) as Row[]).map((r) => ({ productId: r.product_id, profileId: r.profile_id, ncm: r.ncm, cest: r.cest }));

const SELECT = `SELECT d.*, s.number sale_number, o.number order_number, EXISTS(SELECT 1 FROM fiscal_files f WHERE f.document_id = d.id AND f.what = 'autorizado') has_xml
  FROM fiscal_documents d JOIN sales s ON s.id = d.sale_id LEFT JOIN service_orders o ON o.sale_id = d.sale_id`;
const toDoc = (r: Row): FiscalDoc => ({ id: r.id, kind: r.kind, env: r.env, series: r.series, number: r.number, status: r.status, saleId: r.sale_id, saleNumber: r.sale_number, orderNumber: r.order_number, part: r.part, customer: r.customer, total: r.total, key: r.key, protocol: r.protocol, cityNumber: r.city_number, reason: r.reason, offline: r.offline === 1, hasXml: r.has_xml === 1, createdAt: r.created_at, authorizedAt: r.authorized_at });
export function listDocs(db: Db, f: { q?: string; status?: string; before?: number; limit?: number } = {}): FiscalDoc[] {
  const where = ['1=1'], args: (string | number)[] = [];
  if (f.status === 'pendentes') where.push("d.status IN ('pronta','enviando','contingencia','cancelando','inutilizando','rejeitada')");
  else if (f.status) { where.push('d.status = ?'); args.push(f.status); }
  if (f.q) { where.push("(d.customer LIKE ? ESCAPE '\\' OR d.key = ? OR CAST(d.number AS TEXT) = ? OR CAST(s.number AS TEXT) = ?)"); args.push('%' + f.q.replace(/[\\%_]/g, '\\$&') + '%', f.q, f.q, f.q); }
  if (f.before) { where.push('d.created_at < ?'); args.push(f.before); }
  return (db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY d.created_at DESC, d.id LIMIT ?`).all(...args, f.limit ?? 50) as Row[]).map(toDoc);
}
export const getDoc = (db: Db, id: string): FiscalDoc | null => { const r = db.prepare(SELECT + ' WHERE d.id = ?').get(id) as Row | undefined; return r ? toDoc(r) : null; };
export const docsOfSale = (db: Db, saleId: string): FiscalDoc[] => (db.prepare(SELECT + ' WHERE d.sale_id = ? ORDER BY d.created_at').all(saleId) as Row[]).map(toDoc);
export const docEvents = (db: Db, id: string) => (db.prepare('SELECT at, what, detail FROM fiscal_events WHERE document_id = ? ORDER BY id').all(id) as Row[]).map((r) => ({ ...r })) as { at: number; what: string; detail: string }[];
/** Notas da venda que valem ou podem valer: a venda não pode ser desfeita com elas abertas. */
export const liveNotes = (db: Db, saleId: string) => docsOfSale(db, saleId).filter((d) => !['cancelada', 'inutilizada', 'inutilizando', 'rejeitada'].includes(d.status));

export interface Job extends FiscalDoc { ref: NoteRef; request: string; tries: number }
export function getJob(db: Db, id: string): Job | null {
  const r = db.prepare(SELECT + ' WHERE d.id = ?').get(id) as Row | undefined;
  return r ? { ...toDoc(r), ref: { kind: r.kind, env: r.env, series: r.series, number: r.number, doc: JSON.parse(r.doc) }, request: r.request, tries: r.tries } : null;
}
export const dueJobs = (db: Db, now: number, max = 20): string[] => (db.prepare("SELECT id FROM fiscal_documents WHERE status IN ('pronta','enviando','contingencia','cancelando','inutilizando') AND next_at <= ? ORDER BY next_at, created_at LIMIT ?").all(now, max) as Row[]).map((r) => r.id);
export function logEvent(db: Db, id: string, at: number, what: string, detail = '') { db.prepare('INSERT INTO fiscal_events(document_id,at,what,detail) VALUES(?,?,?,?)').run(id, at, what, detail.slice(0, 1000)); }
export function setDoc(db: Db, id: string, now: number, v: { status?: FiscalStatus; key?: string; protocol?: string; cityNumber?: string; reason?: string; request?: string; offline?: boolean; tries?: number; nextAt?: number; authorizedAt?: number; doc?: NoteDoc; customer?: string }) {
  const map: Record<string, string> = { cityNumber: 'city_number', nextAt: 'next_at', authorizedAt: 'authorized_at' }, cols = Object.entries(v).filter(([, x]) => x !== undefined);
  db.prepare(`UPDATE fiscal_documents SET ${cols.map(([k]) => `${map[k] ?? k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...cols.map(([k, x]) => (k === 'doc' ? JSON.stringify(x) : typeof x === 'boolean' ? Number(x) : (x as string | number))), now, id);
}
export function saveFile(db: Db, id: string, what: 'assinado' | 'autorizado' | 'cancelamento', body: string, at: number) {
  db.prepare(`INSERT INTO fiscal_files(document_id,what,body,at) VALUES(?,?,?,?) ON CONFLICT(document_id,what) DO ${what === 'assinado' ? 'UPDATE SET body = excluded.body, at = excluded.at' : 'NOTHING'}`).run(id, what, gzipSync(body), at);
}
export function readFile(db: Db, id: string, what: 'assinado' | 'autorizado' | 'cancelamento'): string | null { const r = db.prepare('SELECT body FROM fiscal_files WHERE document_id = ? AND what = ?').get(id, what) as { body: Uint8Array } | undefined; return r ? gunzipSync(r.body).toString('utf8') : null; }

// ---------------- Da venda para a nota ----------------
interface SaleRow { id: string; number: number; customer: string; discount: number; change: number; items: SoldItem[]; payments: { method: string; amount: number }[]; order: { number: number } | null; blockers: string[] }
function loadSale(db: Db, id: string): SaleRow | null {
  const s = db.prepare('SELECT id, number, customer_name, discount, change FROM sales WHERE id = ?').get(id) as Row | undefined;
  if (!s) return null;
  const items = (db.prepare('SELECT i.product_id, i.ean, i.name, i.unit_price, i.qty, i.total, p.code, p.unit, p.is_service FROM sale_items i LEFT JOIN products p ON p.id = i.product_id WHERE i.sale_id = ? ORDER BY i.line').all(id) as Row[])
    .map((i): SoldItem => ({ productId: i.product_id, code: i.code ?? i.product_id.slice(0, 60), ean: i.ean, name: i.name, unit: i.unit ?? 'un', service: i.is_service === 1, unitPrice: i.unit_price, qty: i.qty, total: i.total }));
  const blockers: string[] = [];
  if (db.prepare('SELECT 1 FROM sale_cancellations WHERE sale_id = ?').get(id)) blockers.push('A venda foi cancelada');
  if (db.prepare('SELECT 1 FROM sale_returns WHERE sale_id = ?').get(id)) blockers.push('A venda teve devolução: a nota precisa ser vista com a contabilidade');
  const o = db.prepare('SELECT number FROM service_orders WHERE sale_id = ?').get(id) as Row | undefined;
  return { id, number: s.number, customer: s.customer_name ?? '', discount: s.discount, change: s.change, items, payments: db.prepare('SELECT method, amount FROM sale_payments WHERE sale_id = ? ORDER BY line').all(id) as unknown as SaleRow['payments'], order: o ? { number: o.number } : null, blockers };
}
const plan = (db: Db, s: SaleRow) => planNotes(s, new Map(productTaxes(db, s.items.map((i) => i.productId)).map((t) => [t.productId, t])), new Map(listProfiles(db).map((p) => [p.id, p])));

/** O que ainda falta para a empresa emitir, em linguagem de quem usa. */
export function setupBlockers(db: Db, missingEngine: string[], now: number): string[] {
  const s = fiscalSettings(db), c = certInfo(db), out = [...missingEngine];
  if (!s.issuer) out.push('Preencha os dados fiscais da empresa');
  if (!c) out.push('Envie o certificado digital');
  else {
    if (Date.parse(c.until) <= now) out.push('O certificado digital venceu');
    // Matriz e filial usam o mesmo certificado: vale a raiz do CNPJ.
    if (s.issuer && c.cnpj && c.cnpj.slice(0, 8) !== s.issuer.cnpj.slice(0, 8)) out.push('O certificado é de outra empresa');
  }
  if (s.issuer && !s.issuer.ie && (s.kinds.nfce || s.kinds.nfe)) out.push('Informe a inscrição estadual para emitir nota de produto');
  return out;
}
const kindOf = (s: FiscalSettings, p: { goods: boolean }, wantsNfe: boolean): FiscalKind => (!p.goods ? 'nfse' : wantsNfe || !s.kinds.nfce ? 'nfe' : 'nfce');
export function recipientFor(db: Db, name: string): Recipient | null { if (!name) return null; const r = db.prepare('SELECT data FROM fiscal_recipients WHERE name = ? COLLATE NOCASE ORDER BY updated_at DESC LIMIT 1').get(name) as Row | undefined; return r ? JSON.parse(r.data) : null; }
export function saleFiscal(db: Db, id: string, missingEngine: string[], now: number): SaleFiscal | null {
  const sale = loadSale(db, id); if (!sale) return null;
  const s = fiscalSettings(db), p = plan(db, sale), docs = docsOfSale(db, id), blockers = [...setupBlockers(db, missingEngine, now), ...sale.blockers];
  return { ready: !blockers.length, blockers, env: s.env, kinds: s.kinds, missing: p.missing, customer: sale.customer, recipient: recipientFor(db, sale.customer), parts: p.parts.map((x) => ({ part: x.part, goods: x.goods, total: x.total, items: x.items.length, kind: kindOf(s, x, false), doc: docs.findLast((d) => d.part === x.part) ?? null })) };
}

const buildDoc = (db: Db, s: FiscalSettings, sale: SaleRow, part: NotePart, recipient: Recipient | null, now: number, old?: NoteDoc): NoteDoc => {
  const pay = getSetting<{ pixDinamico?: { enabled?: boolean } | null }>(db, 'pagamentos', {});
  return { issuer: s.issuer!, recipient, items: part.items, gross: part.gross, discount: part.discount, total: part.total, payments: part.payments, pixDynamic: pay.pixDinamico?.enabled === true, at: old?.offline ? old.at : now, code: old?.offline ? old.code : String(randomInt(10_000_000, 99_999_999)), info: sale.order ? `Ordem de serviço ${sale.order.number}. Venda ${sale.number}` : `Venda ${sale.number}`, offline: old?.offline ?? null };
};
const remember = (db: Db, r: Recipient | null, now: number) => { if (r?.street) db.prepare('INSERT INTO fiscal_recipients(doc,name,data,updated_at) VALUES(?,?,?,?) ON CONFLICT(doc) DO UPDATE SET name=excluded.name,data=excluded.data,updated_at=excluded.updated_at').run(r.doc, r.name, JSON.stringify(r), now); };
function mustReady(db: Db, missingEngine: string[], now: number): FiscalSettings { const b = setupBlockers(db, missingEngine, now); check(!b.length, b.join('. ')); return fiscalSettings(db); }

/** Cria as notas pedidas. O número é reservado aqui; o envio acontece na fila, fora da transação. */
export function createNotes(db: Db, input: { saleId: string; parts: { part: string; kind: FiscalKind }[]; recipient: unknown }, ctx: { userName: string; now: number; missingEngine: string[] }): FiscalDoc[] {
  const s = mustReady(db, ctx.missingEngine, ctx.now), sale = loadSale(db, input.saleId);
  check(sale, 'Venda não encontrada'); check(!sale.blockers.length, sale.blockers.join('. '));
  const p = plan(db, sale), out: string[] = [];
  check(input.parts.length && new Set(input.parts.map((x) => x.part)).size === input.parts.length, 'Escolha qual nota emitir');
  for (const want of input.parts) {
    const part = p.parts.find((x) => x.part === want.part); check(part, 'Esta parte da venda não gera nota');
    check(s.kinds[want.kind] && (want.kind === 'nfse') !== part.goods, `${KIND_LABEL[want.kind]} não está ligada nas configurações`);
    // Nota de produto pela metade é pior que nota nenhuma.
    const lost = p.missing.filter((m) => sale.items.find((i) => i.productId === m.productId)!.service !== part.goods);
    check(!lost.length, `Falta o cadastro fiscal de: ${lost.map((m) => m.name).join(', ')}`);
    check(!db.prepare("SELECT 1 FROM fiscal_documents WHERE sale_id = ? AND part = ? AND status NOT IN ('cancelada','inutilizada','inutilizando')").get(sale.id, part.part), 'Esta venda já tem nota. Veja em Notas fiscais');
    const recipient = asRecipient(want.kind, input.recipient), id = randomUUID(), series = s.series[want.kind], number = nextNumber(db, `fiscal:${s.env}:${want.kind}:${series}`);
    remember(db, recipient, ctx.now);
    db.prepare("INSERT INTO fiscal_documents(id,kind,env,series,number,sale_id,part,status,customer,total,doc,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'pronta',?,?,?,?,?,?)").run(id, want.kind, s.env, series, number, sale.id, part.part, recipient?.name || sale.customer, part.total, JSON.stringify(buildDoc(db, s, sale, part, recipient, ctx.now)), ctx.userName, ctx.now, ctx.now);
    logEvent(db, id, ctx.now, 'criada', `${KIND_LABEL[want.kind]} ${number}, série ${series}`); out.push(id);
  }
  return out.map((id) => getDoc(db, id)!);
}
const asRecipient = (kind: FiscalKind, v: unknown) => { const r = validateRecipient(kind, v); check(!r || docValid(r.doc), 'Documento do cliente inválido'); return r; };

/** Corrigida depois da recusa: mesmo número, dados novos do cadastro. */
export function retryNote(db: Db, id: string, recipient: unknown, ctx: { userName: string; now: number; missingEngine: string[] }): FiscalDoc {
  const job = getJob(db, id); check(job && job.status === 'rejeitada', 'Só nota recusada pode ser enviada de novo');
  const s = mustReady(db, ctx.missingEngine, ctx.now), sale = loadSale(db, job.saleId)!;
  check(!sale.blockers.length, sale.blockers.join('. ')); check(s.env === job.env, 'Esta nota é de outro ambiente');
  const p = plan(db, sale), part = p.parts.find((x) => x.part === job.part);
  check(part && part.total === job.total, 'O cadastro fiscal desta venda mudou. Inutilize o número e emita outra nota');
  const to = asRecipient(job.kind, recipient ?? job.ref.doc.recipient); remember(db, to, ctx.now);
  // 539: o governo já tem outra nota com este número (backup antigo ou outro sistema). Só um número novo resolve.
  if (job.reason.endsWith('(539)')) { const n = nextNumber(db, `fiscal:${job.env}:${job.kind}:${job.series}`); db.prepare('UPDATE fiscal_documents SET number = ? WHERE id = ?').run(n, id); logEvent(db, id, ctx.now, 'número trocado', `${job.number} já usado. Agora ${n}`); }
  setDoc(db, id, ctx.now, { status: 'pronta', reason: '', request: '', key: '', tries: 0, nextAt: 0, customer: to?.name || sale.customer, doc: buildDoc(db, s, sale, part, to, ctx.now, job.ref.doc) });
  logEvent(db, id, ctx.now, 'corrigida', ctx.userName);
  return getDoc(db, id)!;
}
/** Próximo número de cada nota: útil quando a loja já emitia em outro sistema. */
export const peekNumber = (db: Db, env: string, kind: FiscalKind, series: number) => ((db.prepare('SELECT value FROM counters WHERE key = ?').get(`fiscal:${env}:${kind}:${series}`) as Row | undefined)?.value ?? 0) + 1;
export function setNextNumber(db: Db, env: string, kind: FiscalKind, series: number, next: number) {
  const used = (db.prepare('SELECT MAX(number) n FROM fiscal_documents WHERE kind = ? AND env = ? AND series = ?').get(kind, env, series) as Row).n ?? 0;
  check(Number.isSafeInteger(next) && next > used && next <= 999_999_999, `O próximo número da ${KIND_LABEL[kind]} precisa ser maior que ${used}`);
  db.prepare('INSERT INTO counters(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`fiscal:${env}:${kind}:${series}`, next - 1);
}
export const saveSettings = (db: Db, s: FiscalSettings) => setSetting(db, 'fiscal', s);
