import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import forge from 'node-forge';
import { cmd, makeUser, openCash } from './helpers.ts';
import { openDb } from '../../server/db.ts';
import { executeCommand } from '../../server/commands.ts';
import { setEngine } from '../../server/modules/fiscal/runtime.ts';
import { createFiscalQueue } from '../../server/modules/fiscal/fila.ts';
import { NoteError, type Engine, type Outcome } from '../../server/modules/fiscal/motor.ts';
import { danfeBytes } from '../../server/modules/fiscal/danfe.ts';
import { getDoc, getJob, readFile, setupBlockers } from '../../server/modules/fiscal/repo.ts';
import { dpsId, goodsIni, serviceIni, type NoteRef } from '../../server/modules/fiscal/nota.ts';
import { zip } from '../../server/modules/fiscal/zip.ts';
import { cnpjValid, planNotes, validateProfile, type TaxProfile } from '../../src/features/fiscal/fiscal.ts';

const issuer = { cnpj: '11.222.333/0001-81', name: 'Loja Exemplo Segurança Ltda', ie: '110042490114', im: '', crt: '1', street: 'Rua das Flores', number: '120', district: 'Centro', cityCode: '3543402', city: 'Ribeirão Preto', uf: 'SP', zip: '14010-000' };
const client = { doc: '11.444.777/0001-61', name: 'Padaria Aurora', street: 'Av. São José', number: '10', district: 'Vila Nova', cityCode: '3543402', city: 'Ribeirão Preto', uf: 'SP', zip: '14020000' };
function pfx(cnpj = '11222333000181', days = 300, pass = 'segredo-do-cliente'): string {
  const k = forge.pki.rsa.generateKeyPair(1024), c = forge.pki.createCertificate(); c.publicKey = k.publicKey; c.serialNumber = '01'; c.validity.notBefore = new Date(Date.now() - 864e5); c.validity.notAfter = new Date(Date.now() + days * 864e5);
  const who = [{ name: 'commonName', value: 'LOJA EXEMPLO:' + cnpj }]; c.setSubject(who); c.setIssuer(who); c.sign(k.privateKey, forge.md.sha256.create());
  return Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(k.privateKey, [c], pass, { algorithm: '3des' })).getBytes(), 'binary').toString('base64');
}
/** Governo de mentira: guarda o que recebeu e responde conforme o combinado. */
function fakeEngine() {
  const taken = new Map<string, NoteRef>(), sent: string[] = [], st = { online: true, send: 'ok' as 'ok' | 'mudo' | 'recusa' | 'fora', cancel: 'ok' as 'ok' | 'mudo', cancelled: new Set<string>(), prepareError: '' };
  const keyOf = (r: NoteRef) => (r.kind === 'nfse' ? dpsId(r) : `${r.kind}-${r.series}-${r.number}-${r.doc.offline ? 9 : 1}`), done = (r: NoteRef): Outcome => ({ state: 'autorizada', xml: `<nota>${keyOf(r)}</nota>`, key: keyOf(r), protocol: 'P' + keyOf(r) });
  const e: Engine = {
    missing: () => [], online: async () => st.online,
    prepare: async (r) => { if (st.prepareError) throw new NoteError(st.prepareError); return { xml: r.kind === 'nfse' ? serviceIni(r) : goodsIni(r), key: keyOf(r) }; },
    send: async (r) => { sent.push(keyOf(r)); if (st.send === 'fora') return { state: 'incerta', reason: 'sem internet' }; if (st.send === 'recusa') return { state: 'rejeitada', code: '778', reason: 'NCM inexistente' }; taken.set(keyOf(r), r); return st.send === 'mudo' ? { state: 'incerta', reason: 'conexão caiu' } : done(r); },
    consult: async (r) => (st.send === 'fora' ? { state: 'incerta', reason: 'sem internet' } : taken.has(keyOf(r)) ? done(r) : { state: 'nao_consta' }),
    cancel: async (r) => { st.cancelled.add(keyOf(r)); return st.cancel === 'mudo' ? { state: 'incerta', reason: 'caiu' } : { state: 'cancelada', xml: '<evento/>' }; },
    cancelled: async (r) => st.cancelled.has(keyOf(r)), voidNumber: async () => ({ state: 'cancelada', xml: '<inut/>' }), pdf: async () => Buffer.from('%PDF-1.4'),
  };
  return { e, st, sent, taken };
}
function shop(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'fiscal-')), db = openDb(join(dir, 'loja.db')), admin = makeUser(db, 'dona', 'admin'), gov = fakeEngine(); let now = Date.now(); setEngine(gov.e);
  t.after(() => { setEngine(null); if (db.isOpen) db.close(); rmSync(dir, { recursive: true, force: true }); });
  const run = (a: string, d?: unknown) => executeCommand(db, admin, cmd(a, d), { now }).result as any, queue = createFiscalQueue({ db: () => db, engine: gov.e, now: () => now });
  openCash(db, admin); run('store.configure', { edition: 'servicos', name: 'Loja' });
  for (const [id, price, service] of [['cam', 18990, false], ['cabo', 333, false], ['inst', 12000, true]] as const) { run('product.save', { id, code: id, eans: [], name: 'Item ' + id, detail: '', category: 'cftv', price, cost: 100, unit: 'un', minStock: 0, active: true, service }); if (!service) run('stock.receive', { sku: id, qty: 100000, unitCost: 100 }); }
  const setup = (x: object = {}) => { run('fiscal.settings', { issuer, kinds: { nfce: true, nfe: true, nfse: true }, series: { nfce: 1, nfe: 1, nfse: 1 }, offline: true, ...x }); run('fiscal.certificate', { file: pfx(), password: 'segredo-do-cliente' });
    run('fiscal.profile', { id: 'rev', name: 'Revenda', kind: 'produto', cfop: '5102', icms: '102', pis: '49', cofins: '49', reviewedBy: 'Contabilidade Silva' }); run('fiscal.profile', { id: 'ins', name: 'Instalação', kind: 'servico', service: '140601', totalTax: 60000, reviewedBy: 'Contabilidade Silva' });
    run('fiscal.products', { profileId: 'rev', items: [{ productId: 'cam', ncm: '8525.89.29' }, { productId: 'cabo', ncm: '85444900' }] }); run('fiscal.products', { profileId: 'ins', items: [{ productId: 'inst' }] }); };
  const sell = (items: [string, number, number][], discount = 0, extra = 0) => { const total = items.reduce((n, [, q, p]) => n + q * p, 0) - discount; return run('sale.finalize', { customer: 'Padaria Aurora', items: items.map(([productId, q, unitPrice]) => ({ productId, name: productId, ean: null, unitPrice, qty: q * 1000 })), discount, payments: [{ method: 'dinheiro', amount: total + extra }] }).id as string; };
  return { dir, db, run, gov, queue, setup, sell, later: (ms: number) => { now += ms; }, doc: (id: string) => getDoc(db, id)! };
}

test('venda mista vira nota de produto e nota de serviço, fechando em centavos', async (t) => {
  const s = shop(t); s.setup();
  const sale = s.sell([['cam', 3, 18990], ['cabo', 1, 333], ['inst', 4, 12000]], 1001, 500);
  const { docs } = s.run('fiscal.issue', { saleId: sale, parts: [{ part: 'produtos', kind: 'nfe' }, { part: 'servico:ins', kind: 'nfse' }], recipient: client });
  assert.equal(docs[0].total + docs[1].total, 3 * 18990 + 333 + 48000 - 1001); assert.equal(await s.queue.tick(), 2);
  assert.deepEqual(docs.map((d: any) => s.doc(d.id).status), ['autorizada', 'autorizada']);
  const [nfe, nfse] = docs.map((d: any) => readFile(s.db, d.id, 'assinado')!); const v = (k: string, x: string) => Number(new RegExp(`^${k}=(.+)$`, 'm').exec(x)![1]);
  assert.equal(Math.round(v('vNF', nfe) * 100), docs[0].total); assert.match(nfe, /NCM=85258929/); assert.match(nfe, /CSOSN=102/); assert.match(nfe, /tpAmb=2/); assert.doesNotMatch(nfe, /inst/);
  const pays = [...nfe.matchAll(/^vPag=(.+)$/gm)].reduce((n, m) => n + Math.round(Number(m[1]) * 100), 0); assert.equal(pays, docs[0].total, 'troco não entra na nota');
  assert.match(nfse, /ItemListaServico=140601/); assert.equal(Math.round(v('ValorServicos', nfse) * 100) - Math.round(v('DescontoIncondicionado', nfse) * 100), docs[1].total);
  assert.throws(() => s.run('fiscal.issue', { saleId: sale, parts: [{ part: 'produtos', kind: 'nfce' }] }), /já tem nota/);
  assert.throws(() => s.run('sale.cancel', { saleId: sale, reason: 'desistiu' }), /Cancele a nota antes/);
});
test('resposta perdida: consulta e nunca emite duas vezes', async (t) => {
  const s = shop(t); s.setup(); s.gov.st.send = 'mudo';
  const { docs: [d] } = s.run('fiscal.issue', { saleId: s.sell([['cam', 1, 18990]]), parts: [{ part: 'produtos', kind: 'nfce' }] });
  await s.queue.tick(); assert.equal(s.doc(d.id).status, 'enviando'); assert.equal(await s.queue.tick(), 0, 'espera antes de perguntar');
  s.later(60_000); await s.queue.tick(); assert.equal(s.doc(d.id).status, 'autorizada'); assert.equal(s.gov.sent.length, 1);
  // Quando o governo diz que não tem a nota, reenvia o mesmo arquivo, com o mesmo número.
  s.gov.st.send = 'fora'; s.run('fiscal.settings', { issuer, kinds: { nfce: true, nfe: true, nfse: true }, series: { nfce: 1, nfe: 1, nfse: 1 }, offline: false });
  const { docs: [e] } = s.run('fiscal.issue', { saleId: s.sell([['cam', 1, 18990]]), parts: [{ part: 'produtos', kind: 'nfce' }] }); await s.queue.tick(); s.later(60_000); await s.queue.tick(); assert.equal(s.gov.sent.length, 2, 'sem resposta da consulta, não envia');
  s.gov.st.send = 'ok'; s.later(600_000); await s.queue.tick(); assert.equal(s.doc(e.id).status, 'autorizada'); assert.deepEqual(s.gov.sent.slice(1), [s.gov.sent[1], s.gov.sent[1]]); assert.equal(s.doc(e.id).number, d.number + 1);
});
test('sem internet a NFC-e sai em contingência e é enviada depois; a NF-e espera', async (t) => {
  const s = shop(t); s.setup(); s.gov.st.online = false; s.gov.st.send = 'fora';
  const { docs: [d] } = s.run('fiscal.issue', { saleId: s.sell([['cam', 1, 18990]]), parts: [{ part: 'produtos', kind: 'nfce' }] }); await s.queue.tick();
  assert.equal(s.doc(d.id).status, 'contingencia'); assert.equal(s.gov.sent.length, 0); assert.match(readFile(s.db, d.id, 'assinado')!, /tpEmis=9[\s\S]*dhCont=.+[\s\S]*xJust=/);
  s.later(120_000); await s.queue.tick(); assert.equal(s.doc(d.id).status, 'contingencia'); s.gov.st.online = true; s.gov.st.send = 'ok'; s.later(600_000); await s.queue.tick(); assert.equal(s.doc(d.id).status, 'autorizada'); assert.equal(s.doc(d.id).offline, true); assert.equal(s.gov.taken.size, 1);
});
test('recusada mantém o número ao corrigir; cancelamento perdido é confirmado na consulta', async (t) => {
  const s = shop(t); s.setup(); s.gov.st.send = 'recusa'; const sale = s.sell([['cam', 1, 18990]]);
  const { docs: [d] } = s.run('fiscal.issue', { saleId: sale, parts: [{ part: 'produtos', kind: 'nfce' }] }); await s.queue.tick(); assert.match(s.doc(d.id).reason, /NCM inexistente \(778\)/);
  s.run('fiscal.products', { profileId: 'rev', items: [{ productId: 'cam', ncm: '85258919' }] }); s.gov.st.send = 'ok'; const r = s.run('fiscal.retry', { id: d.id }); assert.equal(r.number, d.number); await s.queue.tick(); assert.equal(s.doc(d.id).status, 'autorizada'); assert.match(readFile(s.db, d.id, 'assinado')!, /NCM=85258919/);
  assert.throws(() => s.run('fiscal.cancel', { id: d.id, reason: 'curto' }), /15 letras/);
  s.gov.st.cancel = 'mudo'; s.run('fiscal.cancel', { id: d.id, reason: 'Cliente desistiu da compra' }); await s.queue.tick(); assert.equal(s.doc(d.id).status, 'cancelando'); s.later(60_000); await s.queue.tick(); assert.equal(s.doc(d.id).status, 'cancelada'); assert.equal(s.run('sale.cancel', { saleId: sale, reason: 'desistiu', externalConfirmed: true }).cancelled, true);
  // Número de nota recusada que não será usada.
  s.gov.st.send = 'recusa'; const { docs: [x] } = s.run('fiscal.issue', { saleId: s.sell([['cabo', 1, 333]]), parts: [{ part: 'produtos', kind: 'nfce' }] }); await s.queue.tick(); s.run('fiscal.void', { id: x.id, reason: 'Venda desfeita antes da nota' }); await s.queue.tick(); assert.equal(s.doc(x.id).status, 'inutilizada');
  // Erro achado antes do envio não vai ao governo.
  s.gov.st.prepareError = 'IE do emitente inválida (209)'; const n = s.gov.sent.length, { docs: [y] } = s.run('fiscal.issue', { saleId: s.sell([['cabo', 1, 333]]), parts: [{ part: 'produtos', kind: 'nfce' }] }); await s.queue.tick(); assert.equal(s.doc(y.id).status, 'rejeitada'); assert.equal(s.gov.sent.length, n);
});
test('produção só abre depois de testar cada tipo; troca de ambiente recomeça a numeração', async (t) => {
  const s = shop(t); s.setup();
  assert.throws(() => s.run('fiscal.production', { reviewedBy: 'Contador' }), /Falta: NFC-e, NF-e, NFS-e/);
  const sale = s.sell([['cam', 1, 18990], ['inst', 1, 12000]]); s.run('fiscal.issue', { saleId: sale, parts: [{ part: 'produtos', kind: 'nfe' }, { part: 'servico:ins', kind: 'nfse' }], recipient: client }); s.run('fiscal.issue', { saleId: s.sell([['cam', 1, 18990]]), parts: [{ part: 'produtos', kind: 'nfce' }] });
  assert.throws(() => s.run('fiscal.production', { reviewedBy: 'Contador' }), /em andamento/); await s.queue.tick();
  assert.throws(() => s.run('fiscal.production', {}), /quem conferiu/); assert.equal(s.run('fiscal.production', { reviewedBy: 'Contador' }).env, 'producao');
  const { docs: [d] } = s.run('fiscal.issue', { saleId: s.sell([['cam', 1, 18990]]), parts: [{ part: 'produtos', kind: 'nfce' }] }); assert.equal(d.number, 1); assert.equal(d.env, 'producao'); await s.queue.tick(); assert.match(readFile(s.db, d.id, 'assinado')!, /tpAmb=1/);
});
test('certificado: senha não é guardada, empresa e validade conferidas', (t) => {
  const s = shop(t); s.setup();
  const stored = readdirSync(join(s.dir, 'fiscal')); assert.deepEqual(stored, ['certificado.pfx']);
  for (const table of ['settings', 'command_log', 'audit_log']) assert.doesNotMatch(JSON.stringify(s.db.prepare(`SELECT * FROM ${table}`).all()), /segredo-do-cliente/);
  assert.doesNotMatch(readFileSync(join(s.dir, 'fiscal/certificado.pfx')).toString('latin1'), /segredo/);
  assert.throws(() => s.run('fiscal.certificate', { file: pfx(), password: 'errada' }), /Confira o arquivo/); assert.throws(() => s.run('fiscal.certificate', { file: pfx(undefined, -0.5), password: 'segredo-do-cliente' }), /venceu/);
  s.run('fiscal.certificate', { file: pfx('11444777000161'), password: 'segredo-do-cliente' }); assert.match(setupBlockers(s.db, [], Date.now()).join(), /outra empresa/);
});
test('cadastro fiscal recusa o que não sabe montar', (t) => {
  assert.equal(cnpjValid('11222333000181'), true); assert.equal(cnpjValid('11222333000182'), false);
  const base = { id: 'a', name: 'Perfil', kind: 'produto', cfop: '5102', icms: '102', pis: '49', cofins: '49', reviewedBy: 'Silva' }, v = (x: object, crt: '1' | '3' = '1') => validateProfile({ ...base, ...x }, crt, '2026-12-23');
  assert.throws(() => v({ icms: '201' }), /não serve/); assert.throws(() => v({ icms: '500' }), /5405/); assert.throws(() => v({ cfop: '6102' }), /CFOP/); assert.throws(() => v({ icms: '00' }, '3'), /alíquota do ICMS/); assert.throws(() => v({ reviewedBy: '' }), /conferiu/); assert.throws(() => v({ ibscbs: { cst: '200', cClass: '000001' } }), /CST 000/);
  const p = v({}) as TaxProfile, item = { productId: 'x', code: 'x', ean: null, name: 'x', unit: 'un', service: false, unitPrice: 100, qty: 1000, total: 100 };
  assert.deepEqual(planNotes({ items: [item, { ...item, productId: 'y' }], discount: 1, payments: [{ method: 'pix', amount: 199 }], change: 0 }, new Map([['x', { productId: 'x', profileId: 'a', ncm: '1', cest: '' }]]), new Map([['a', p]])).missing.map((m) => m.productId), ['y']);
  const s = shop(t); s.setup(); s.run('product.save', { id: 'novo', code: 'novo', eans: [], name: 'Sem cadastro', detail: '', category: 'cftv', price: 500, cost: 1, unit: 'un', minStock: 0, active: true }); s.run('stock.receive', { sku: 'novo', qty: 5000, unitCost: 1 });
  assert.throws(() => s.run('fiscal.issue', { saleId: s.sell([['cam', 1, 18990], ['novo', 1, 500]]), parts: [{ part: 'produtos', kind: 'nfce' }] }), /Sem cadastro/);
  assert.throws(() => s.run('fiscal.issue', { saleId: s.sell([['cam', 1, 18990]]), parts: [{ part: 'produtos', kind: 'nfe' }] }), /exige o CPF ou CNPJ/);
  assert.throws(() => s.run('fiscal.settings', { issuer: { ...issuer, crt: '3' }, kinds: { nfce: true }, series: { nfce: 1, nfe: 1, nfse: 1 } }), /regime/);
});
test('NFC-e no papel tem chave, consulta e QR Code, uma vez por clique', async (t) => {
  const s = shop(t); s.setup(); const { docs: [d] } = s.run('fiscal.issue', { saleId: s.sell([['cam', 1, 18990]]), parts: [{ part: 'produtos', kind: 'nfce' }] }); await s.queue.tick();
  assert.throws(() => s.run('fiscal.print', { id: d.id }), /Nenhuma impressora/);
  const j = { ...getJob(s.db, d.id)!, key: '3'.repeat(44) }, qr = 'https://exemplo.sp.gov.br/qrcode?p=' + '3'.repeat(44) + '|3|2';
  const text = Buffer.from(danfeBytes(j, `<qrCode><![CDATA[${qr}]]></qrCode><urlChave>https://exemplo.sp.gov.br/consulta</urlChave>`, '80mm')).toString('latin1');
  for (const x of ['3333 3333', 'exemplo.sp.gov.br/consulta', '\x1d(k', qr, 'SEM VALOR FISCAL', 'CNPJ 11.222.333/0001-81', 'VALOR A PAGAR']) assert.ok(text.includes(x), x);
});
test('texto da venda não vira campo da nota e o zip abre', (t) => {
  const s = shop(t); s.setup(); s.run('product.save', { id: 'mal', code: 'mal', eans: [], name: 'Cabo\nvNF=1', detail: '', category: 'cftv', price: 500, cost: 1, unit: 'un', minStock: 0, active: true }); s.run('stock.receive', { sku: 'mal', qty: 5000, unitCost: 1 }); s.run('fiscal.products', { profileId: 'rev', items: [{ productId: 'mal', ncm: '85444900' }] });
  const { docs: [d] } = s.run('fiscal.issue', { saleId: s.sell([['mal', 1, 500]]), parts: [{ part: 'produtos', kind: 'nfce' }] }), doc = JSON.parse((s.db.prepare('SELECT doc FROM fiscal_documents WHERE id = ?').get(d.id) as { doc: string }).doc);
  assert.equal(goodsIni({ kind: 'nfce', env: 'homologacao', series: 1, number: 1, doc }).match(/^vNF=/gm)!.length, 1);
  const z = zip([{ name: 'NFC-e/a.xml', body: '<a/>' }, { name: 'b.xml', body: 'é'.repeat(500) }]); assert.equal(z.readUInt32LE(0), 0x04034b50); assert.equal(z.readUInt16LE(z.length - 12), 2);
});
