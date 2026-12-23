// O que a loja manda para o celular do técnico e o que faz com o que volta.
import { randomUUID } from 'node:crypto';
import { getSetting, nextNumber, setSetting, transaction, type Db } from '../../db.ts';
import { audit } from '../../audit.ts';
import { check } from '../../errors.ts';
import { isInt } from '../../../src/features/shared/rules.ts';
import { partStates, type FieldInfo } from '../../../src/features/servicos/ordens.ts';
import { loadCatalog } from '../p1/repo.ts';
import { getOrder, listFieldOrders, orderRules } from './repo.ts';

type Row = Record<string, any>;
interface CloudInfo { recursos: string[]; tecnicos: string[]; tipos: { chave: string; rotulo: string; minutos: number }[] }
const KEY = 'cloud.info', NONE: CloudInfo = { recursos: [], tecnicos: [], tipos: [] };
export const cloudInfo = (db: Db) => getSetting<CloudInfo>(db, KEY, NONE);
const text = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

/** Guarda o que o app aceita e quem são os técnicos. Devolve true quando algo mudou. */
export function saveCloudInfo(db: Db, b: Row): boolean {
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const next: CloudInfo = {
    recursos: list(b.recursos).map((x) => text(x, 40)).filter(Boolean).slice(0, 20), tecnicos: list(b.tecnicos).map((x) => text(x, 80)).filter(Boolean).slice(0, 200),
    tipos: list(b.tipos).slice(0, 40).map((t: Row) => ({ chave: text(t?.chave, 40), rotulo: text(t?.rotulo, 60), minutos: isInt(t?.minutos, 1, 10_000) ? t.minutos : 60 })).filter((t) => t.chave && t.rotulo),
  };
  if (JSON.stringify(next) === JSON.stringify(cloudInfo(db))) return false;
  setSetting(db, KEY, next); return true;
}
export const forgetCloudInfo = (db: Db) => { setSetting(db, KEY, NONE); db.exec('UPDATE service_order_field SET seq = 0'); };
export const fieldOn = (db: Db) => !!getSetting(db, 'cloud.link', null) && cloudInfo(db).recursos.includes('campo');
/** O app do dono já sabe responder a pedidos de aprovação. */
export const approvalsOn = (db: Db) => !!getSetting(db, 'cloud.link', null) && cloudInfo(db).recursos.includes('aprovar');
export function fieldInfo(db: Db): FieldInfo {
  const i = cloudInfo(db), linked = fieldOn(db);
  return { linked, technicians: linked ? i.tecnicos : [], types: linked ? i.tipos.map((t) => ({ key: t.chave, label: t.rotulo, minutes: t.minutos })) : [] };
}

/** Lista completa para o app. Sem custo nem preço; o valor a receber só vai quando a loja permite. */
export function fieldOutbox(db: Db, now: number) {
  const orders = listFieldOrders(db).slice(0, 300), street = orderRules(db).street;
  const catalog = new Map(loadCatalog(db, [...new Set(orders.flatMap((o) => [...o.items.map((i) => i.productId), ...o.parts.map((p) => p.sku)]))]).map((p) => [p.id, p]));
  return {
    os: orders.map((o) => ({
      id: o.id, numero: o.number, cliente: o.customer, telefone: o.phone, endereco: o.address, servico: o.description, tipo: o.fieldType, tecnico: o.technician, quando: o.scheduledAt, rodada: o.round,
      receber: street ? Math.max(0, o.total - o.paid) : null,
      conferidos: Object.fromEntries(o.receipts.filter((r) => r.accepted !== null).map((r) => [r.id, r.accepted])),
      pecas: partStates(o, (id) => !!catalog.get(id) && !catalog.get(id)!.service).map((s) => { const p = catalog.get(s.sku)!; return { sku: s.sku, nome: [p.name, p.detail].filter(Boolean).join(' ').slice(0, 200), un: p.unit, qtd: s.needed, levadas: s.out }; }),
    })),
    encerradas: (db.prepare(`SELECT id, status, kind FROM service_orders WHERE updated_at > ? AND (status IN ('concluida','faturada','cancelada') OR kind = 'bancada') ORDER BY updated_at DESC LIMIT 500`).all(now - 60 * 86_400_000) as Row[])
      .map((r) => ({ id: r.id, como: r.status === 'cancelada' || r.kind === 'bancada' ? 'cancelada' : 'concluida' })),
  };
}

const ms = (v: unknown) => { const n = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(n) ? n : null; };
const METHODS = ['dinheiro', 'pix', 'credito', 'debito'];

/** Aplica o retrato de uma OS vindo do celular. Repetido ou atrasado não muda nada. */
export function applyField(db: Db, d: Row, now: number): boolean {
  if (typeof d?.os !== 'string' || !isInt(d.seq, 0, Number.MAX_SAFE_INTEGER)) return false;
  return transaction(db, () => {
    const o = getOrder(db, d.os);
    if (!o) return false;
    const old = db.prepare('SELECT seq, doc FROM service_order_field WHERE order_id = ?').get(d.os) as Row | undefined;
    if (old && d.seq <= old.seq) return false;
    const list = (v: unknown) => (Array.isArray(v) ? v : []) as Row[], qty = (v: unknown) => isInt(v, 0, 100_000_000);
    const doc = {
      status: text(d.status, 20), round: isInt(d.rodada) ? d.rodada : 0, technician: text(d.tecnico, 80), checkIn: ms(d.checkIn), checkOut: ms(d.checkOut), note: text(d.observacao, 500),
      answers: list(d.respostas).slice(0, 100).map((a) => ({ label: text(a.rotulo, 60), value: text(a.valor, 4000) })), checklist: list(d.checklist).slice(0, 100).map((c) => ({ label: text(c.rotulo, 120), done: c.feito === true })),
      used: Object.fromEntries(Object.entries((d.pecas?.usadas ?? {}) as Row).filter(([k, v]) => k.length <= 64 && qty(v)).slice(0, 200)),
      extras: list(d.pecas?.extras).slice(0, 30).filter((x) => text(x.id, 64) && text(x.nome, 120) && qty(x.qtd)).map((x) => ({ id: text(x.id, 64), name: text(x.nome, 120), qty: x.qtd })),
    };
    db.prepare('INSERT INTO service_order_field(order_id,seq,doc,updated_at) VALUES(?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET seq=excluded.seq,doc=excluded.doc,updated_at=excluded.updated_at').run(d.os, d.seq, JSON.stringify(doc), now);
    const pay = db.prepare('INSERT INTO service_order_receipts(id,order_id,method,amount,person,at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING');
    for (const r of list(d.recebimentos).slice(0, 50)) if (text(r.id, 64) && METHODS.includes(r.forma) && isInt(r.valor, 1)) pay.run(text(r.id, 64), d.os, r.forma, r.valor, text(r.quem, 80) || 'Técnico', ms(r.em) ?? now);
    const file = db.prepare('INSERT INTO service_order_files(id,order_id,kind,moment,caption,at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING'), ids = new Set<string>();
    for (const a of list(d.anexos).slice(0, 200)) if (/^[0-9a-f-]{36}$/.test(String(a.id)) && (a.tipo === 'foto' || a.tipo === 'assinatura')) { ids.add(a.id); file.run(a.id, d.os, a.tipo, text(a.momento, 20), text(a.legenda, 120), ms(a.em) ?? now); }
    // Foto apagada pelo técnico antes de concluir some também daqui.
    for (const f of o.files) if (!ids.has(f.id)) db.prepare('DELETE FROM service_order_files WHERE id = ?').run(f.id);
    const before = old ? JSON.parse(old.doc).status : '';
    if (doc.status === 'concluida' && before !== 'concluida') audit(db, { at: now, action: 'order.fieldDone', userName: `Campo: ${doc.technician || 'sem técnico'}`, entity: 'os:' + o.number });
    return true;
  });
}

/** Serviço novo que o técnico viu na rua: entra como orçamento, para a loja pôr preço e falar com o cliente. */
export function createFromField(db: Db, d: Row, who: string, now: number, requestId: string): string {
  const customer = text(d.cliente, 120), description = text(d.servico, 1000);
  check(customer && description, 'Pedido inválido');
  const owner = db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1").get() as { id: string } | undefined;
  check(owner, 'A loja não tem administrador ativo');
  const id = /^[0-9a-f-]{36}$/.test(requestId) ? requestId : randomUUID(), number = nextNumber(db, 'service_order');
  db.prepare("INSERT INTO service_orders(id,number,kind,status,customer,phone,address,technician,description,created_by,created_at,updated_at) VALUES(?,?,'campo','orcamento',?,?,?,?,?,?,?,?)")
    .run(id, number, customer, text(d.telefone, 30), text(d.endereco, 200), text(d.tecnico, 80), description, owner.id, now, now);
  audit(db, { at: now, action: 'order.save', userName: `Campo: ${who}`, entity: 'os:' + number, detail: { origem: 'pedido do técnico' } });
  return `Virou o orçamento ${number} na loja`;
}
