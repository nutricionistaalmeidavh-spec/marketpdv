import { registerRoute } from '../routes.ts';
import { AppError } from '../errors.ts';
import { getSetting } from '../db.ts';
import { can } from '../permissions.ts';
import { KIND_LABEL, KINDS } from '../../src/features/fiscal/fiscal.ts';
import { certInfo, docEvents, fiscalSettings, getDoc, getJob, listDocs, listProfiles, peekNumber, productTaxes, readFile, saleFiscal, setupBlockers } from '../modules/fiscal/repo.ts';
import { fiscalEngine } from '../modules/fiscal/runtime.ts';
import { zip } from '../modules/fiscal/zip.ts';

const need = (url: URL, k: string) => { const v = url.searchParams.get(k) ?? ''; if (!v || v.length > 64) throw new AppError(400, 'Pedido inválido'); return v; };
registerRoute({
  method: 'GET', path: '/api/fiscal', permission: 'sale',
  handler: ({ db, user }) => {
    const s = fiscalSettings(db), admin = can(user, 'settings');
    return { settings: admin ? s : { ...s, issuer: null }, blockers: setupBlockers(db, fiscalEngine(db).missing(), Date.now()), cert: admin ? certInfo(db) : null, hasCsc: !!getSetting(db, 'fiscal.csc', null), next: Object.fromEntries(KINDS.map((k) => [k, peekNumber(db, s.env, k, s.series[k])])), profiles: can(user, 'catalog') ? listProfiles(db) : [], taxes: can(user, 'catalog') ? productTaxes(db) : [] };
  },
});
registerRoute({ method: 'GET', path: '/api/fiscal/docs', permission: 'sale', handler: ({ db, url }) => { const q = url.searchParams; return { docs: listDocs(db, { q: (q.get('q') ?? '').trim().slice(0, 80), status: (q.get('status') ?? '').slice(0, 20), before: Number(q.get('before')) || undefined }) }; } });
registerRoute({ method: 'GET', path: '/api/fiscal/doc', permission: 'sale', handler: ({ db, url }) => { const id = need(url, 'id'), j = getJob(db, id); if (!j) throw new AppError(404, 'Nota não encontrada'); return { doc: getDoc(db, id), events: docEvents(db, id), recipient: j.ref.doc.recipient }; } });
registerRoute({ method: 'GET', path: '/api/fiscal/sale', permission: 'sale', handler: ({ db, url }) => { const r = saleFiscal(db, need(url, 'id'), fiscalEngine(db).missing(), Date.now()); if (!r) throw new AppError(404, 'Venda não encontrada'); return r; } });
/** PDF e XML vão como texto (base64) para servir também o caixa em rede, que se identifica por cabeçalho. */
registerRoute({
  method: 'GET', path: '/api/fiscal/pdf', permission: 'sale',
  handler: async ({ db, url }) => {
    const j = getJob(db, need(url, 'id')), xml = j && (readFile(db, j.id, 'autorizado') ?? (j.offline ? readFile(db, j.id, 'assinado') : null));
    if (!j || !xml) throw new AppError(404, 'A nota ainda não foi autorizada');
    try { return { name: `${KIND_LABEL[j.kind]}-${j.number}.pdf`, body: (await fiscalEngine(db).pdf(j.ref, xml, j.status === 'cancelada')).toString('base64') }; } catch (e) { throw new AppError(502, (e as Error).message); }
  },
});
registerRoute({ method: 'GET', path: '/api/fiscal/xml', permission: 'sale', handler: ({ db, url }) => { const d = getDoc(db, need(url, 'id')), xml = d && readFile(db, d.id, 'autorizado'); if (!xml) throw new AppError(404, 'A nota ainda não foi autorizada'); return { name: `${d.key}.xml`, body: Buffer.from(xml).toString('base64') }; } });
registerRoute({
  method: 'GET', path: '/api/fiscal/month', permission: 'finance',
  handler: ({ db, url }) => {
    const m = /^(\d{4})-(\d{2})$/.exec(url.searchParams.get('month') ?? ''); if (!m) throw new AppError(400, 'Mês inválido');
    const from = new Date(Number(m[1]), Number(m[2]) - 1, 1).getTime(), to = new Date(Number(m[1]), Number(m[2]), 1).getTime(), env = fiscalSettings(db).env;
    const rows = db.prepare("SELECT d.id, d.kind, d.key, f.what FROM fiscal_documents d JOIN fiscal_files f ON f.document_id = d.id AND f.what <> 'assinado' WHERE d.env = ? AND d.authorized_at >= ? AND d.authorized_at < ? ORDER BY d.kind, d.number").all(env, from, to) as { id: string; kind: keyof typeof KIND_LABEL; key: string; what: 'autorizado' | 'cancelamento' }[];
    if (!rows.length) throw new AppError(404, 'Nenhuma nota autorizada neste mês');
    return { name: `notas-${m[0]}${env === 'producao' ? '' : '-teste'}.zip`, count: new Set(rows.map((r) => r.id)).size, body: zip(rows.map((r) => ({ name: `${KIND_LABEL[r.kind]}/${r.key}${r.what === 'cancelamento' ? '-cancelamento' : ''}.xml`, body: readFile(db, r.id, r.what)! }))).toString('base64') };
  },
});
/** Endereço pelo CEP. Sem internet, a pessoa digita. */
registerRoute({
  method: 'GET', path: '/api/fiscal/cep', permission: 'sale',
  handler: async ({ url }) => {
    const cep = (url.searchParams.get('cep') ?? '').replace(/\D/g, ''); if (cep.length !== 8) throw new AppError(400, 'O CEP tem 8 números');
    let r: Record<string, string>;
    try { const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(6000), redirect: 'error' }); r = (await res.json()) as Record<string, string>; } catch { throw new AppError(502, 'Não deu para buscar o CEP agora. Preencha o endereço'); }
    if ('erro' in r || !/^\d{7}$/.test(r.ibge ?? '')) throw new AppError(404, 'CEP não encontrado');
    return { zip: cep, street: String(r.logradouro ?? '').slice(0, 60), district: String(r.bairro ?? '').slice(0, 60), city: String(r.localidade ?? '').slice(0, 60), uf: String(r.uf ?? '').slice(0, 2), cityCode: r.ibge };
  },
});
