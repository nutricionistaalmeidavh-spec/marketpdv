// Comandos da nota fiscal. Aqui só se decide e grava; falar com o governo é trabalho da fila.
import { registerCommand } from '../commands.ts';
import { setSetting, type Db } from '../db.ts';
import { check, ruleError } from '../errors.ts';
import { localDate, RuleError } from '../../src/features/shared/rules.ts';
import { KIND_LABEL, KINDS, OFFLINE_UFS, reasonOk, validateIssuer, validateProductTax, validateProfile, type FiscalKind, type FiscalSettings } from '../../src/features/fiscal/fiscal.ts';
import { createNotes, fiscalSettings, getDoc, getJob, listProfiles, logEvent, readFile, retryNote, saveSettings, setDoc, setNextNumber, setupBlockers } from '../modules/fiscal/repo.ts';
import { fiscalEngine } from '../modules/fiscal/runtime.ts';
import { danfeBytes } from '../modules/fiscal/danfe.ts';
import { enqueueBytes } from '../modules/peripherals/runtime.ts';
import { installPfx } from '../modules/fiscal/certificado.ts';
import { loadCatalog } from '../modules/p1/repo.ts';

function rules<T>(fn: () => T): T { try { return fn(); } catch (e) { if (e instanceof RuleError) throw ruleError(e.message); throw e; } }
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const idOf = (v: unknown) => { const id = obj(v).id; check(typeof id === 'string' && id.length > 0 && id.length <= 64, 'Nota inválida'); return id; };
const missing = (db: Db) => fiscalEngine(db).missing();
const noteName = (d: { kind: FiscalKind; number: number }) => `nota:${KIND_LABEL[d.kind]} ${d.number}`;

registerCommand({
  action: 'fiscal.settings', permission: 'settings',
  parse: (v) => rules(() => {
    const d = obj(v), kinds = obj(d.kinds), series = obj(d.series), next = obj(d.next), n = (x: unknown, what: string) => { check(Number.isSafeInteger(x) && (x as number) >= 1 && (x as number) <= 999, what); return x as number; };
    const cscId = String(d.cscId ?? '').trim(), csc = typeof d.csc === 'string' ? d.csc.trim() : null;
    check(!cscId || /^\d{1,6}$/.test(cscId), 'O número do CSC tem até 6 dígitos'); check(!csc || csc.length <= 60, 'CSC inválido');
    return { issuer: validateIssuer(d.issuer), kinds: Object.fromEntries(KINDS.map((k) => [k, kinds[k] === true])) as FiscalSettings['kinds'], series: Object.fromEntries(KINDS.map((k) => [k, n(series[k], 'A série vai de 1 a 999')])) as FiscalSettings['series'], next: Object.fromEntries(KINDS.filter((k) => next[k] !== undefined).map((k) => [k, next[k] as number])) as Partial<Record<FiscalKind, number>>, offline: d.offline === true, ask: d.ask !== false, cscId, csc };
  }),
  run: ({ db }, { next, csc, ...d }) => {
    const old = fiscalSettings(db);
    check(d.kinds.nfce || d.kinds.nfe || d.kinds.nfse, 'Ligue pelo menos um tipo de nota');
    check(!d.offline || OFFLINE_UFS.includes(d.issuer.uf), 'A emissão sem internet ainda não foi conferida para este estado');
    // O perfil de imposto foi conferido para um regime: mudar o regime exige conferir de novo.
    check(!old.issuer || old.issuer.crt === d.issuer.crt || !listProfiles(db).length, 'Para mudar o regime da empresa, apague antes os perfis de imposto e cadastre os novos com a contabilidade');
    saveSettings(db, { ...d, env: old.env });
    for (const k of KINDS) if (next[k] !== undefined) setNextNumber(db, old.env, k, d.series[k], next[k]!);
    if (csc !== null) setSetting(db, 'fiscal.csc', csc && d.cscId ? { id: d.cscId.padStart(6, '0'), value: csc } : null);
    return { ok: true };
  },
  auditDetail: (d) => ({ cnpj: d.issuer.cnpj, regime: d.issuer.crt, notas: KINDS.filter((k) => d.kinds[k]), semInternet: d.offline }),
});
registerCommand({
  action: 'fiscal.certificate', permission: 'settings',
  parse: (v) => { const d = obj(v); check(typeof d.file === 'string' && d.file.length > 100 && d.file.length <= 200_000 && /^[A-Za-z0-9+/=]+$/.test(d.file), 'Escolha o arquivo .pfx do certificado'); check(typeof d.password === 'string' && d.password.length <= 128, 'Informe a senha do certificado'); return { file: d.file, password: d.password }; },
  run: ({ db, now }, d) => installPfx(db, Buffer.from(d.file, 'base64'), d.password, now),
  auditDetail: (_d, r) => ({ empresa: r.name, validade: r.until.slice(0, 10) }),
});
registerCommand({
  action: 'fiscal.profile', permission: 'settings',
  parse: (v) => obj(v),
  run: ({ db, now }, d) => {
    const s = fiscalSettings(db); check(s.issuer, 'Preencha antes os dados fiscais da empresa');
    const p = rules(() => validateProfile(d, s.issuer!.crt, localDate(now))), old = listProfiles(db).find((x) => x.id === p.id);
    check(!old || old.kind === p.kind, 'Um perfil de produto não vira de serviço. Crie outro');
    check(!listProfiles(db).some((x) => x.id !== p.id && x.name.toLowerCase() === p.name.toLowerCase()), 'Já existe um perfil com este nome');
    db.prepare('INSERT INTO fiscal_profiles(id,name,kind,data,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,data=excluded.data,updated_at=excluded.updated_at').run(p.id, p.name, p.kind, JSON.stringify(p), now);
    return p;
  },
  entity: (_d, r) => 'perfil:' + r.name, auditDetail: (_d, r) => ({ ...r, ibscbs: r.ibscbs ? r.ibscbs.cClass : null }),
});
registerCommand({
  action: 'fiscal.profileDelete', permission: 'settings', parse: idOf,
  run: ({ db }, id) => { db.prepare('DELETE FROM product_tax WHERE profile_id = ?').run(id); check(db.prepare('DELETE FROM fiscal_profiles WHERE id = ?').run(id).changes, 'Perfil não encontrado'); return { id }; },
  entity: (id) => 'perfil:' + id,
});
registerCommand({
  action: 'fiscal.products', permission: 'catalog',
  parse: (v) => { const d = obj(v); check(typeof d.profileId === 'string' && Array.isArray(d.items) && d.items.length > 0 && d.items.length <= 500, 'Escolha os produtos'); return { profileId: d.profileId, items: d.items as unknown[] }; },
  run: ({ db, now }, d) => {
    const profile = listProfiles(db).find((p) => p.id === d.profileId); check(profile, 'Escolha o perfil de imposto');
    const list = rules(() => d.items.map((i) => validateProductTax(i, profile))), catalog = new Map(loadCatalog(db, list.map((t) => t.productId)).map((p) => [p.id, p]));
    const put = db.prepare('INSERT INTO product_tax(product_id,profile_id,ncm,cest,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET profile_id=excluded.profile_id,ncm=excluded.ncm,cest=excluded.cest,updated_at=excluded.updated_at');
    for (const t of list) { const p = catalog.get(t.productId); check(p, 'Produto não encontrado'); check((profile.kind === 'servico') === !!p.service, `${p.name}: o perfil é de ${profile.kind === 'servico' ? 'serviço' : 'produto'}`); put.run(t.productId, t.profileId, t.ncm, t.cest, now); }
    return { count: list.length };
  },
  auditDetail: (d, r) => ({ perfil: d.profileId, itens: r.count }),
});
registerCommand({
  action: 'fiscal.production', permission: 'settings',
  parse: (v) => { const d = obj(v), by = String(d.reviewedBy ?? '').trim(); check(d.on === false || by.length >= 3 && by.length <= 80, 'Informe quem conferiu as notas de teste na contabilidade'); return { on: d.on !== false, reviewedBy: by }; },
  run: ({ db, now }, d) => {
    const s = fiscalSettings(db);
    check(!db.prepare("SELECT 1 FROM fiscal_documents WHERE env = ? AND status IN ('pronta','enviando','contingencia','cancelando','inutilizando')").get(s.env), 'Espere as notas em andamento terminarem');
    if (d.on) {
      const b = setupBlockers(db, missing(db), now); check(!b.length, b.join('. '));
      const tested = new Set((db.prepare("SELECT DISTINCT kind FROM fiscal_documents WHERE env = 'homologacao' AND authorized_at IS NOT NULL").all() as { kind: FiscalKind }[]).map((r) => r.kind)), left = KINDS.filter((k) => s.kinds[k] && !tested.has(k));
      check(!left.length, `Antes, autorize uma nota de teste de cada tipo ligado. Falta: ${left.map((k) => KIND_LABEL[k]).join(', ')}`);
    }
    saveSettings(db, { ...s, env: d.on ? 'producao' : 'homologacao' });
    return { env: d.on ? 'producao' : 'homologacao' };
  },
  auditDetail: (d, r) => ({ ambiente: r.env, conferidoPor: d.reviewedBy }),
});
registerCommand({
  action: 'fiscal.issue', permission: 'sale',
  parse: (v) => { const d = obj(v); check(typeof d.saleId === 'string' && d.saleId.length <= 64 && Array.isArray(d.parts) && d.parts.length > 0 && d.parts.length <= 20, 'Venda inválida'); return { saleId: d.saleId, recipient: d.recipient ?? null, parts: d.parts.map((p) => { const x = obj(p); check(typeof x.part === 'string' && KINDS.includes(x.kind as FiscalKind), 'Nota inválida'); return { part: x.part, kind: x.kind as FiscalKind }; }) }; },
  run: ({ db, user, now }, d) => ({ docs: rules(() => createNotes(db, d, { userName: user.name, now, missingEngine: missing(db) })) }),
  entity: (_d, r) => r.docs.map(noteName).join(', '), auditDetail: (_d, r) => ({ venda: r.docs[0]?.saleNumber, total: r.docs.reduce((n, x) => n + x.total, 0) }),
});
registerCommand({
  action: 'fiscal.retry', permission: 'sale',
  parse: (v) => ({ id: idOf(v), recipient: obj(v).recipient ?? null }),
  run: ({ db, user, now }, d) => rules(() => retryNote(db, d.id, d.recipient, { userName: user.name, now, missingEngine: missing(db) })),
  entity: (_d, r) => noteName(r),
});
registerCommand({
  action: 'fiscal.cancel', permission: 'cancel',
  parse: (v) => ({ id: idOf(v), reason: rules(() => reasonOk(obj(v).reason)) }),
  run: ({ db, user, now }, d) => {
    const n = getDoc(db, d.id); check(n && n.status === 'autorizada', 'Só nota autorizada pode ser cancelada');
    setDoc(db, d.id, now, { status: 'cancelando', request: d.reason, reason: '', tries: 0, nextAt: 0 }); logEvent(db, d.id, now, 'cancelamento pedido', `${user.name}: ${d.reason}`);
    return getDoc(db, d.id)!;
  },
  entity: (_d, r) => noteName(r), auditDetail: (d) => ({ motivo: d.reason }),
});
registerCommand({
  action: 'fiscal.void', permission: 'cancel',
  parse: (v) => ({ id: idOf(v), reason: rules(() => reasonOk(obj(v).reason)) }),
  run: ({ db, user, now }, d) => {
    const n = getDoc(db, d.id); check(n && n.status === 'rejeitada', 'Só nota recusada pode ter o número inutilizado');
    check(!n.offline, 'Esta nota já foi entregue ao cliente sem internet. Corrija e envie de novo com o mesmo número');
    setDoc(db, d.id, now, { status: 'inutilizando', request: d.reason, tries: 0, nextAt: 0 }); logEvent(db, d.id, now, 'inutilização pedida', `${user.name}: ${d.reason}`);
    return getDoc(db, d.id)!;
  },
  entity: (_d, r) => noteName(r), auditDetail: (d) => ({ motivo: d.reason }),
});
registerCommand({
  action: 'fiscal.print', permission: 'sale', parse: idOf,
  run: ({ db, now, commandId }, id) => {
    const j = getJob(db, id), xml = j && (readFile(db, id, 'autorizado') ?? (j.offline ? readFile(db, id, 'assinado') : null));
    check(j && xml && j.kind === 'nfce', 'Só a NFC-e autorizada sai na impressora de cupom'); check(j.status !== 'cancelada', 'Esta nota foi cancelada');
    check(enqueueBytes(db, `danfe:${commandId}`, (p) => danfeBytes(j, xml, p.paper), now), 'Nenhuma impressora de cupom ativa. Salve o PDF');
    return { kind: j.kind, number: j.number };
  },
  entity: (_d, r) => noteName(r),
});
