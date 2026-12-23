// Edição da loja e ordens de serviço: orçamento, autorização, peças e sinal.
import { registerCommand, type CommandContext } from '../commands.ts';
import { getSetting, nextNumber, setSetting, type Db } from '../db.ts';
import { check, ruleError } from '../errors.ts';
import { can } from '../permissions.ts';
import { addDays, isInt, localDate, RuleError } from '../../src/features/shared/rules.ts';
import { DEFAULT_STORE, validateStore, type StoreProfile } from '../../src/features/edicao/edicao.ts';
import { checkDiscount, orderTotal, partStates, qtyText, pendingReceipts, requiredToAuthorize, validateAuthorization, validateLines, validateOrder, validateRules, validateSerials, type Authorization, type Coverage, type OrderItem, type ServiceOrder } from '../../src/features/servicos/ordens.ts';
import { hasWarranty } from '../modules/servicos/garantia.ts';
import { getOrder, mustOrder, orderRules, reservedBySku, restockFromOrder, shelfQty } from '../modules/servicos/repo.ts';
import { loadCashBook, loadCatalog, loadStockSnapshot, saveCashBook, saveStock } from '../modules/p1/repo.ts';
import { recordReceipt, recordRefund } from '../../src/features/cash/shift.ts';
import { issue } from '../../src/features/stock/ledger.ts';
import { formatBRL } from '../../src/domain/money.ts';
import { validateTechnician } from '../../src/features/servicos/lucro.ts';
import { getLicense } from '../modules/licenca/instancia.ts';
import { randomUUID } from 'node:crypto';

function rules<T>(fn: () => T): T {
  try { return fn(); } catch (e) { if (e instanceof RuleError) throw ruleError(e.message); throw e; }
}
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
const orderId = (v: unknown) => { const id = obj(v).id; check(typeof id === 'string' && id.length > 0 && id.length <= 64, 'Ordem de serviço inválida'); return id; };
const osEntity = (_d: unknown, r: { number: number }) => 'os:' + r.number;
const touch = (db: Db, id: string, now: number, status?: string) =>
  db.prepare('UPDATE service_orders SET status = COALESCE(?, status), updated_at = ? WHERE id = ?').run(status ?? null, now, id);
const partsOf = (db: Db, o: ServiceOrder) => {
  const ids = [...new Set([...o.items.map((i) => i.productId), ...o.parts.map((p) => p.sku)])];
  const catalog = new Map(loadCatalog(db, ids).map((p) => [p.id, p]));
  return { catalog, states: partStates(o, (id) => !!catalog.get(id) && !catalog.get(id)!.service) };
};

export const storeProfile = (db: Db): StoreProfile => getSetting(db, 'store.profile', DEFAULT_STORE);

registerCommand({
  action: 'store.configure',
  permission: 'settings',
  parse: (v) => rules(() => validateStore(v)),
  run: ({ db }, d) => { setSetting(db, 'store.profile', d); return d; },
  entity: (d) => d.edition,
  auditDetail: (d) => ({ ...d }),
});
registerCommand({
  action: 'store.orderRules',
  permission: 'settings',
  parse: (v) => rules(() => validateRules(v)),
  run: ({ db }, d) => { setSetting(db, 'orders.rules', d); return d; },
  auditDetail: (d) => ({ ...d }),
});

// ---------------- Autorização ----------------
/** Falta pagar para autorizar? Liberar assim mesmo exige marcar a exceção e ter (ou pedir) permissão financeira. */
function missingDeposit(db: Db, total: number, paid: number, a: Authorization | null): number {
  const missing = Math.max(0, requiredToAuthorize(orderRules(db), total) - paid);
  if (missing) check(a?.exception, `A loja exige pagamento antes de autorizar. Falta receber ${formatBRL(missing)}`, );
  return missing;
}
const depositApproval = (ctx: { db: Db; user: CommandContext['user'] }, total: number, paid: number, a: Authorization | null) =>
  a?.exception && missingDeposit(ctx.db, total, paid, a) && !can(ctx.user, 'finance')
    ? { reason: 'Autorizar sem o pagamento exigido precisa do gerente', permission: 'finance' as const } : null;
const setAuth = (db: Db, id: string, a: Authorization, userId: string, total: number, now: number) =>
  db.prepare('UPDATE service_orders SET auth_at=?,auth_by=?,auth_how=?,auth_user=?,auth_total=? WHERE id=?').run(now, a.by, a.how, userId, total, id);
/** O que não há na prateleira, já descontadas as reservas de outras OS. */
function shortages(db: Db, o: ServiceOrder) {
  const others = reservedBySku(db, o.id), { catalog, states } = partsOf(db, o);
  return states.flatMap((s) => { const missing = s.left - Math.max(0, shelfQty(db, s.sku) - (others.get(s.sku) ?? 0)); return missing > 0 ? [{ sku: s.sku, name: catalog.get(s.sku)?.name ?? s.sku, qty: missing }] : []; });
}

/** Itens com o preço combinado: o que já estava autorizado mantém o preço; o resto usa o do catálogo. */
function priced(db: Db, items: { productId: string; qty: number }[], old: ServiceOrder | null, coverage: Coverage = old?.coverage ?? ''): OrderItem[] {
  const catalog = new Map(loadCatalog(db, items.map((i) => i.productId)).map((p) => [p.id, p]));
  const kept = new Map(old && old.status !== 'orcamento' ? old.items.map((i) => [i.productId, i.price]) : []);
  return items.map((i) => {
    const p = catalog.get(i.productId);
    check(p && (p.active || kept.has(i.productId)), 'Produto ou serviço inexistente ou inativo');
    check(p.unit === 'kg' || i.qty % 1000 === 0, `Quantidade fracionária inválida para ${p.name}`);
    // Garantia não cobra nada; contrato cobre a mão de obra, e a peça é cobrada.
    const free = coverage === 'garantia' || (coverage === 'contrato' && p.service);
    return { productId: i.productId, qty: i.qty, price: free ? 0 : kept.get(i.productId) ?? p.price };
  });
}
/** Se os itens diminuíram, o desconto não passa do que restou. */
const capDiscount = (db: Db, id: string) => { const o = getOrder(db, id)!, gross = orderTotal(o.items); if (o.discount > gross) db.prepare('UPDATE service_orders SET discount = ? WHERE id = ?').run(gross, id); };
/** Uma OS autorizada só muda de valor para cima com nova autorização. */
const raises = (old: ServiceOrder | null, total: number) => !!old?.auth && old.status !== 'orcamento' && total > old.auth.total;

registerCommand({
  action: 'order.save',
  permission: 'sale',
  parse: (v) => rules(() => validateOrder(v)),
  approval: ({ db, user }, d) => {
    const old = getOrder(db, d.id);
    if (!old) return d.warrantyOf && !hasWarranty(db, d.warrantyOf, localDate(Date.now())) && !can(user, 'discount') ? { reason: 'A garantia dessa OS já venceu. Atender sem cobrar precisa do gerente', permission: 'discount' } : null;
    const total = rules(() => orderTotal(priced(db, d.items, old), old.discount));
    return raises(old, total) ? depositApproval({ db, user }, total, old.paid, d.authorization) : null;
  },
  summary: ({ db }, d) => { const old = getOrder(db, d.id); return [...(old ? [['OS', String(old.number)] as [string, string]] : []), ['Cliente', d.customer], ['Serviço', d.description.slice(0, 120)], ...(old ? [['Valor novo', formatBRL(orderTotal(priced(db, d.items, old), old.discount))] as [string, string]] : [])]; },
  run: ({ db, user, now }, d) => {
    const old = getOrder(db, d.id);
    if (old) mustOrder(db, d.id, 'orcamento', 'autorizada', 'execucao');
    const origin = !old && d.warrantyOf ? mustOrder(db, d.warrantyOf, 'concluida', 'faturada') : null, coverage: Coverage = old?.coverage ?? (origin ? 'garantia' : '');
    const items = priced(db, d.items, old, coverage), total = rules(() => orderTotal(items, old?.discount));
    if (old && old.status !== 'orcamento') {
      check(items.length || coverage, 'A OS autorizada precisa ter ao menos um item');
      const { catalog, states } = partsOf(db, old);
      for (const s of states) check((items.find((i) => i.productId === s.sku)?.qty ?? 0) >= s.out, `${catalog.get(s.sku)?.name}: ${qtyText(s.out)} já saiu do estoque. Registre a devolução antes de diminuir`);
      if (raises(old, total)) check(d.authorization, `O valor passou de ${formatBRL(old.auth!.total)} para ${formatBRL(total)}. Registre a nova autorização do cliente`);
    }
    db.prepare(
      `INSERT INTO service_orders(id,number,kind,status,customer,phone,address,equipment,technician,description,scheduled_at,items,total,field_type,coverage,coverage_ref,created_by,created_at,updated_at) VALUES(?,?,?,'orcamento',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,customer=excluded.customer,phone=excluded.phone,address=excluded.address,equipment=excluded.equipment,technician=excluded.technician,
       description=excluded.description,scheduled_at=excluded.scheduled_at,items=excluded.items,total=excluded.total,field_type=excluded.field_type,updated_at=excluded.updated_at`,
    ).run(d.id, old?.number ?? nextNumber(db, 'service_order'), d.kind, d.customer, d.phone, d.address, d.equipment, d.technician, d.description, d.scheduledAt, JSON.stringify(items), total, d.fieldType, coverage, origin?.id ?? null, user.id, now, now);
    capDiscount(db, d.id);
    if (origin) { setAuth(db, d.id, { by: `Garantia da OS ${origin.number}`, how: 'garantia', exception: false }, user.id, 0, now); touch(db, d.id, now, 'autorizada'); }
    if (raises(old, total)) { missingDeposit(db, total, old!.paid, d.authorization); setAuth(db, d.id, d.authorization!, user.id, total, now); }
    // Item retirado do pedido não pode continuar separado.
    for (const p of old?.parts ?? []) { const left = Math.max(0, (items.find((i) => i.productId === p.sku)?.qty ?? 0) - (p.taken - p.returned)); if (p.separated > left) db.prepare('UPDATE service_order_parts SET separated = ? WHERE order_id = ? AND sku = ?').run(left, d.id, p.sku); }
    return getOrder(db, d.id)!;
  },
  entity: osEntity,
  auditDetail: (d, r) => ({ status: r.status, items: d.items.length, total: r.total, ...(d.authorization ? { autorizou: d.authorization.by, excecao: d.authorization.exception } : {}) }),
});

/** Também é o caminho do dono, quando autoriza pelo celular. */
export function authorizeOrder(db: Db, id: string, a: Authorization, userId: string, now: number) {
  const o = mustOrder(db, id, 'orcamento');
  check(o.items.length, 'Inclua peças ou serviços antes de autorizar');
  const missing = missingDeposit(db, o.total, o.paid, a);
  setAuth(db, o.id, a, userId, o.total, now);
  touch(db, o.id, now, 'autorizada');
  const next = getOrder(db, o.id)!;
  return { number: o.number, order: next, shortages: shortages(db, next), missing };
}
const orderSummary = (o: ServiceOrder | null): [string, string][] => (o ? [['OS', String(o.number)], ['Cliente', o.customer], ['Serviço', o.description.slice(0, 120)], ['Valor da OS', formatBRL(o.total)]] : []);

export function setDiscount(db: Db, id: string, discount: number, now: number) {
  const o = mustOrder(db, id, 'orcamento', 'autorizada', 'execucao', 'concluida');
  rules(() => checkDiscount(o, discount));
  const total = orderTotal(o.items, discount);
  db.prepare('UPDATE service_orders SET discount = ?, total = ?, updated_at = ? WHERE id = ?').run(discount, total, now, id);
  return { number: o.number, discount, total };
}
registerCommand({
  action: 'order.discount',
  permission: 'sale',
  parse: (v) => { const discount = obj(v).discount; check(isInt(discount), 'Desconto inválido'); return { id: orderId(v), discount }; },
  approval: ({ db, user }, d) => {
    const o = mustOrder(db, d.id, 'orcamento', 'autorizada', 'execucao', 'concluida');
    rules(() => checkDiscount(o, d.discount));
    return d.discount > o.discount && !can(user, 'discount') ? { reason: `Desconto de ${formatBRL(d.discount)} na OS ${o.number} precisa de aprovação`, permission: 'discount' } : null;
  },
  summary: ({ db }, d) => { const o = getOrder(db, d.id); return o ? [...orderSummary(o).slice(0, 3), ['Valor cheio', formatBRL(orderTotal(o.items))], ['Desconto', formatBRL(d.discount)], ['Fica por', formatBRL(orderTotal(o.items, d.discount))]] : []; },
  run: ({ db, now }, d) => setDiscount(db, d.id, d.discount, now),
  entity: osEntity,
  auditDetail: (d, r) => ({ desconto: d.discount, total: r.total }),
});

registerCommand({
  action: 'technician.save',
  permission: 'finance',
  parse: (v) => rules(() => validateTechnician(v)),
  run: ({ db, now }, d) => {
    const same = db.prepare('SELECT id FROM technicians WHERE name = ? COLLATE NOCASE').get(d.name) as { id: string } | undefined, id = d.id ?? randomUUID();
    check(!same || same.id === d.id, `${d.name} já está na lista`);
    if (d.id) check(db.prepare('UPDATE technicians SET name = ?, service_bps = ?, parts_bps = ?, active = ? WHERE id = ?').run(d.name, d.serviceBps, d.partsBps, d.active ? 1 : 0, id).changes, 'Técnico não encontrado');
    else db.prepare('INSERT INTO technicians(id,name,service_bps,parts_bps,active,created_at) VALUES(?,?,?,?,?,?)').run(id, d.name, d.serviceBps, d.partsBps, d.active ? 1 : 0, now);
    return { ...d, id };
  },
  entity: (_d, r) => 'tecnico:' + r.id,
  auditDetail: (d) => ({ nome: d.name, servico: d.serviceBps, pecas: d.partsBps, ativo: d.active }),
});

registerCommand({
  action: 'order.authorize',
  permission: 'sale',
  parse: (v) => ({ id: orderId(v), ...rules(() => validateAuthorization(v)) }),
  approval: ({ db, user }, d) => { const o = getOrder(db, d.id); return o ? depositApproval({ db, user }, o.total, o.paid, d) : null; },
  summary: ({ db }, d) => orderSummary(getOrder(db, d.id)),
  run: ({ db, user, now }, d) => authorizeOrder(db, d.id, d, user.id, now),
  entity: osEntity,
  auditDetail: (d, r) => ({ autorizou: d.by, como: d.how, total: r.order.total, ...(r.missing ? { excecao: true, faltava: r.missing } : {}) }),
});

// ---------------- Estoquista ----------------
const parseParts = (v: unknown) => rules(() => validateLines(obj(v).items, 'sku').map((i) => ({ sku: i.key, qty: i.qty })));
const person = (v: unknown) => { const s = typeof v === 'string' ? v.trim() : ''; check(s && s.length <= 80, 'Informe quem está com as peças'); return s; };
const ensurePart = (db: Db, id: string, sku: string) => db.prepare('INSERT INTO service_order_parts(order_id,sku) VALUES(?,?) ON CONFLICT DO NOTHING').run(id, sku);
const logMove = (c: CommandContext, id: string, kind: 'saida' | 'volta', who: string, items: { sku: string; qty: number }[], tag = '') =>
  c.db.prepare('INSERT INTO service_order_moves(id,order_id,kind,person,items,user_id,user_name,at) VALUES(?,?,?,?,?,?,?,?)').run(c.commandId + tag, id, kind, who, JSON.stringify(items), c.user.id, c.user.name, c.now);

type Line = { sku: string; qty: number };
/** Saída do estoque com o técnico. Devolve o que ficou com saldo negativo. */
function deliver(c: CommandContext, o: ServiceOrder, to: string, items: Line[], tag = '') {
  const { db, now, user } = c, { catalog, states } = partsOf(db, o), before = loadStockSnapshot(db, items.map((i) => i.sku)), short: { sku: string; name: string; qty: number }[] = [];
  let book = before;
  for (const i of items) {
    const s = states.find((x) => x.sku === i.sku), name = catalog.get(i.sku)?.name ?? i.sku;
    check(s, 'Esta peça não faz parte da OS');
    check(i.qty <= s.left, `${name}: faltam só ${qtyText(s.left)} para entregar. Para levar mais, aumente o item na OS`);
    const r = rules(() => issue(book, { id: `${c.commandId}${tag}:${i.sku}`, sku: i.sku, qty: i.qty, kind: 'saida', reason: `OS ${o.number}: retirada por ${to}`, ref: 'os:' + o.id }, localDate(now), now));
    book = r.book;
    if (r.shortage) short.push({ sku: i.sku, name, qty: r.shortage });
    ensurePart(db, o.id, i.sku);
    db.prepare('UPDATE service_order_parts SET taken = taken + ?, separated = MAX(0, separated - ?) WHERE order_id = ? AND sku = ?').run(i.qty, i.qty, o.id, i.sku);
  }
  saveStock(db, before, book, user.id);
  logMove(c, o.id, 'saida', to, items, tag);
  touch(db, o.id, now, 'execucao');
  return short;
}
/** Volta ao estoque. `leftover`: não foi usada e sai também da OS e do valor. */
function giveBack(c: CommandContext, o: ServiceOrder, from: string, items: Line[], leftover: boolean, tag = '') {
  const { db, now, user } = c, { catalog, states } = partsOf(db, o);
  for (const i of items) {
    const s = states.find((x) => x.sku === i.sku);
    check(s && i.qty <= s.out, `${catalog.get(i.sku)?.name ?? 'Peça'}: só ${qtyText(s?.out ?? 0)} saiu nesta OS`);
    restockFromOrder(db, { orderId: o.id, sku: i.sku, qty: i.qty, id: c.commandId + tag, reason: `OS ${o.number}: devolvido por ${from}`, now, userId: user.id });
  }
  if (leftover && o.status !== 'cancelada') {
    const rest = o.items.flatMap((i) => { const back = items.find((x) => x.sku === i.productId)?.qty ?? 0; return i.qty > back ? [{ ...i, qty: i.qty - back }] : []; });
    db.prepare('UPDATE service_orders SET items = ?, total = ? WHERE id = ?').run(JSON.stringify(rest), orderTotal(rest, o.discount), o.id);
    capDiscount(db, o.id);
  }
  logMove(c, o.id, 'volta', from, items, tag);
  touch(db, o.id, now);
}

/** Marca o que já foi separado (valor total por peça; zero desfaz). */
registerCommand({
  action: 'order.pick',
  permission: 'picking',
  parse: (v) => {
    const raw = obj(v).items;
    check(Array.isArray(raw) && raw.length > 0 && raw.length <= 100, 'Itens inválidos');
    const items = raw.map((r) => { const i = obj(r); check(typeof i.sku === 'string' && isInt(i.qty, 0, 100_000_000), 'Item ou quantidade inválida'); return { sku: i.sku, qty: i.qty }; });
    return { id: orderId(v), items };
  },
  run: ({ db, now }, d) => {
    const o = mustOrder(db, d.id, 'autorizada', 'execucao'), { catalog, states } = partsOf(db, o);
    for (const i of d.items) {
      const s = states.find((x) => x.sku === i.sku);
      check(s, 'Esta peça não faz parte da OS');
      check(i.qty <= s.left, `${catalog.get(i.sku)?.name}: faltam ${qtyText(s.left)} para entregar`);
      ensurePart(db, o.id, i.sku);
      db.prepare('UPDATE service_order_parts SET separated = ? WHERE order_id = ? AND sku = ?').run(i.qty, o.id, i.sku);
    }
    touch(db, o.id, now);
    return { number: o.number };
  },
  entity: osEntity,
  auditDetail: (d) => ({ items: d.items }),
});

/** Retirada pelo técnico: é aqui que a peça sai do estoque, paga ou não. */
registerCommand({
  action: 'order.deliver',
  permission: 'picking',
  parse: (v) => { const d = { id: orderId(v), to: person(obj(v).to), items: parseParts(v) }; check(d.items.length, 'Selecione as peças'); return d; },
  run: (c, d) => {
    const o = mustOrder(c.db, d.id, 'autorizada', 'execucao'), shortages = deliver(c, o, d.to, d.items);
    return { number: o.number, shortages };
  },
  entity: osEntity,
  auditDetail: (d) => ({ para: d.to, items: d.items }),
});

/** Peça que voltou. `leftover`: não foi usada e sai da OS; sem isso, volta a ficar reservada. */
registerCommand({
  action: 'order.giveBack',
  permission: 'picking',
  parse: (v) => { const d = { id: orderId(v), from: person(obj(v).from), leftover: obj(v).leftover === true, items: parseParts(v) }; check(d.items.length, 'Selecione as peças'); return d; },
  run: (c, d) => {
    const o = mustOrder(c.db, d.id, 'autorizada', 'execucao', 'cancelada');
    giveBack(c, o, d.from, d.items, d.leftover);
    return { number: o.number };
  },
  entity: osEntity,
  auditDetail: (d) => ({ de: d.from, sobrou: d.leftover, items: d.items }),
});

// ---------------- Conclusão e sinal ----------------
registerCommand({
  action: 'order.complete',
  permission: 'sale',
  parse: (v) => ({ id: orderId(v) }),
  run: ({ db, now }, d) => {
    const o = mustOrder(db, d.id, 'autorizada', 'execucao');
    check(!o.field?.toReview, 'Confira antes o que o técnico informou no celular');
    return { number: o.number, status: finish(db, o, now) };
  },
  entity: osEntity,
});
/** Fecha o serviço, dá a garantia e, quando não há nada a cobrar, encerra a OS. */
function finish(db: Db, o: ServiceOrder, now: number): 'concluida' | 'faturada' {
  const { catalog, states } = partsOf(db, o);
  check(o.items.length || o.coverage, 'Inclua peças ou serviços antes de concluir');
  const waiting = states.filter((s) => s.left > 0).map((s) => `${qtyText(s.left)} de ${catalog.get(s.sku)?.name}`);
  check(!waiting.length, `Falta retirar do estoque: ${waiting.join(', ')}. Se não foi usado, tire o item da OS`);
  check(o.paid <= o.total, `O cliente já pagou ${formatBRL(o.paid - o.total)} a mais. Devolva a diferença antes de concluir`);
  const free = !!o.coverage && o.total === 0, status = free ? 'faturada' : 'concluida';
  check(!free || !pendingReceipts(o).length, 'Confira antes o dinheiro que o técnico recebeu');
  if (o.coverage !== 'garantia') for (const i of o.items) { const days = catalog.get(i.productId)?.warrantyDays ?? 0; if (days) db.prepare('INSERT OR REPLACE INTO service_order_warranties(order_id,sku,days,until) VALUES(?,?,?,?)').run(o.id, i.productId, days, addDays(localDate(now), days)); }
  db.prepare('UPDATE service_orders SET completed_at = ? WHERE id = ?').run(now, o.id);
  touch(db, o.id, now, status);
  return status;
}
registerCommand({
  action: 'order.reopen',
  permission: 'sale',
  parse: (v) => ({ id: orderId(v) }),
  run: ({ db, now }, d) => {
    const o = mustOrder(db, d.id, 'concluida', 'faturada');
    check(o.status === 'concluida' || !o.saleId, `A OS ${o.number} já foi cobrada. Cancele a venda antes de reabrir`);
    db.prepare('DELETE FROM service_order_warranties WHERE order_id = ?').run(o.id);
    // Se o técnico já tinha concluído, o atendimento volta para o celular dele.
    db.prepare('UPDATE service_orders SET completed_at = NULL, field_round = field_round + ? WHERE id = ?').run(o.field?.status === 'concluida' ? 1 : 0, o.id);
    touch(db, o.id, now, 'execucao');
    return { number: o.number };
  },
  entity: osEntity,
});

/** Confere de uma vez o que veio do celular: sobras voltam ao estoque, peças a mais entram na OS e o serviço é concluído. */
registerCommand({
  action: 'order.review',
  permission: 'picking',
  parse: (v) => {
    const d = obj(v), extras = Array.isArray(d.extras) ? d.extras : [];
    check(extras.length <= 30, 'Itens inválidos');
    return {
      id: orderId(v), leftovers: rules(() => validateLines(d.leftovers, 'sku').map((i) => ({ sku: i.key, qty: i.qty }))),
      extras: extras.map((r) => { const x = obj(r); check(typeof x.id === 'string' && typeof x.productId === 'string' && isInt(x.qty, 1, 100_000_000), 'Escolha o produto de cada peça a mais'); return { id: x.id, productId: x.productId, qty: x.qty }; }),
      authorization: d.authorization ? rules(() => validateAuthorization(d.authorization)) : null,
    };
  },
  approval: (ctx, d) => { const p = reviewPlan(ctx.db, d); return p.raised ? depositApproval(ctx, p.total, p.o.paid, d.authorization) : null; },
  run: (c, d) => {
    const { db, now, user } = c, p = reviewPlan(db, d), who = p.o.field!.technician || p.o.technician || 'Técnico';
    if (d.leftovers.length) giveBack(c, p.o, who, d.leftovers, true, ':volta');
    let shortages: { sku: string; name: string; qty: number }[] = [];
    if (d.extras.length) {
      check(can(user, 'sale'), 'Incluir peças na OS precisa de permissão de venda');
      if (p.raised) { check(d.authorization, `Com as peças a mais o valor passou de ${formatBRL(p.o.auth!.total)} para ${formatBRL(p.total)}. Registre a autorização do cliente`); missingDeposit(db, p.total, p.o.paid, d.authorization); setAuth(db, p.o.id, d.authorization, user.id, p.total, now); }
      db.prepare('UPDATE service_orders SET items = ?, total = ? WHERE id = ?').run(JSON.stringify(p.items), p.total, p.o.id);
      capDiscount(db, p.o.id);
      shortages = deliver(c, getOrder(db, p.o.id)!, who, p.extras, ':extra');
    }
    db.prepare('UPDATE service_order_field SET reviewed_round = ? WHERE order_id = ?').run(p.o.round, p.o.id);
    const o = getOrder(db, p.o.id)!, left = partsOf(db, o).states.some((s) => s.left > 0);
    // Peça reservada que ninguém retirou, ou dinheiro a devolver: a OS fica aberta para a loja resolver.
    const done = !left && o.paid <= o.total && (o.items.length > 0 || !!o.coverage);
    if (done && !(o.total === 0 && pendingReceipts(o).length)) finish(db, o, now); else touch(db, o.id, now, 'execucao');
    return { number: o.number, done, shortages };
  },
  entity: osEntity,
  auditDetail: (d) => ({ sobras: d.leftovers, extras: d.extras }),
});
function reviewPlan(db: Db, d: { id: string; leftovers: Line[]; extras: { id: string; productId: string; qty: number }[] }) {
  const o = mustOrder(db, d.id, 'autorizada', 'execucao');
  check(o.field?.toReview, `A OS ${o.number} não tem atendimento a conferir`);
  check(new Set(d.extras.map((x) => x.id)).size === d.extras.length && d.extras.every((x) => o.field!.extras.some((y) => y.id === x.id)), 'Peça a mais desconhecida. Abra a conferência de novo');
  const extra = new Map<string, number>(), back = new Map(d.leftovers.map((l) => [l.sku, l.qty]));
  for (const x of d.extras) extra.set(x.productId, (extra.get(x.productId) ?? 0) + x.qty);
  const kept = o.items.flatMap((i) => { const qty = i.qty - (back.get(i.productId) ?? 0) + (extra.get(i.productId) ?? 0); return qty > 0 ? [{ ...i, qty }] : []; });
  const added = priced(db, [...extra].filter(([k]) => !o.items.some((i) => i.productId === k)).map(([productId, qty]) => ({ productId, qty })), null, o.coverage), items = [...kept, ...added];
  const catalog = new Map(loadCatalog(db, [...extra.keys()]).map((p) => [p.id, p]));
  for (const k of extra.keys()) check(catalog.get(k) && !catalog.get(k)!.service, 'Escolha um produto com estoque para a peça a mais');
  const total = rules(() => orderTotal(items, o.discount));
  return { o, items, total, raised: raises(o, total), extras: [...extra].map(([sku, qty]) => ({ sku, qty })) };
}

/** Dinheiro que o técnico recebeu: só entra no caixa quando alguém da loja confirma. */
registerCommand({
  action: 'order.receipt',
  permission: 'cash',
  parse: (v) => {
    const d = obj(v), reason = typeof d.reason === 'string' ? d.reason.trim() : '';
    check(typeof d.receipt === 'string' && typeof d.accept === 'boolean', 'Recebimento inválido');
    check(d.accept || (reason.length >= 3 && reason.length <= 300), 'Informe por que o recebimento não confere');
    return { receipt: d.receipt, accept: d.accept, reason };
  },
  run: (c, d) => {
    const r = c.db.prepare('SELECT order_id, method, amount, accepted, person FROM service_order_receipts WHERE id = ?').get(d.receipt) as { order_id: string; method: Method; amount: number; accepted: number | null; person: string } | undefined;
    check(r, 'Recebimento não encontrado');
    check(r.accepted === null, 'Este recebimento já foi conferido');
    const o = mustOrder(c.db, r.order_id, 'orcamento', 'autorizada', 'execucao', 'concluida');
    if (d.accept) {
      const before = loadCashBook(c.db, c.user.id);
      saveCashBook(c.db, before, rules(() => recordReceipt(before, c.user.id, { id: c.commandId, method: r.method, amount: r.amount, ref: 'os:' + o.id, reason: `OS ${o.number}: recebido por ${r.person}` }, c.now)), c.user.id);
      pay(c, o.id, 'sinal', r.method, r.amount);
    }
    c.db.prepare('UPDATE service_order_receipts SET accepted = ?, reason = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(d.accept ? 1 : 0, d.reason, c.user.id, c.now, d.receipt);
    touch(c.db, o.id, c.now);
    return { number: o.number, amount: r.amount };
  },
  entity: osEntity,
  auditDetail: (d, r) => ({ aceito: d.accept, valor: r.amount, ...(d.reason ? { motivo: d.reason } : {}) }),
});

/** Números de série instalados: a lista enviada substitui a anterior. */
registerCommand({
  action: 'order.serials',
  permission: 'picking',
  parse: (v) => { const d = obj(v); check(typeof d.sku === 'string', 'Escolha o produto'); return { id: orderId(v), sku: d.sku, serials: rules(() => validateSerials(d.serials)) }; },
  run: ({ db, now }, d) => {
    const o = getOrder(db, d.id), item = o?.items.find((i) => i.productId === d.sku);
    check(o && o.status !== 'cancelada' && item, 'Este produto não está na OS');
    check(d.serials.length * 1000 <= item.qty, `A OS tem ${qtyText(item.qty)} deste produto. Informe no máximo um número por unidade`);
    for (const s of d.serials) {
      const other = db.prepare("SELECT o.number FROM service_order_serials x JOIN service_orders o ON o.id = x.order_id WHERE x.sku = ? AND x.serial = ? AND x.order_id <> ? AND o.status <> 'cancelada' AND o.coverage <> 'garantia'").get(d.sku, s, o.id) as { number: number } | undefined;
      check(!other || o.coverage === 'garantia', `O número ${s} já está na OS ${other?.number}`);
    }
    db.prepare('DELETE FROM service_order_serials WHERE order_id = ? AND sku = ?').run(o.id, d.sku);
    const put = db.prepare('INSERT INTO service_order_serials(order_id,sku,serial) VALUES(?,?,?)');
    for (const s of d.serials) put.run(o.id, d.sku, s);
    db.prepare('UPDATE service_orders SET updated_at = ? WHERE id = ?').run(now, o.id);
    return { number: o.number };
  },
  entity: osEntity,
  auditDetail: (d) => ({ produto: d.sku, numeros: d.serials }),
});

const METHODS = ['dinheiro', 'pix', 'credito', 'debito'] as const;
type Method = (typeof METHODS)[number];
const parseMoney = (v: unknown) => {
  const { method, amount } = obj(v);
  check(METHODS.includes(method as Method), 'Forma de pagamento inválida');
  check(isInt(amount, 1, 100_000_000), 'Valor inválido');
  return { id: orderId(v), method: method as Method, amount };
};
const pay = (c: CommandContext, id: string, kind: 'sinal' | 'devolucao', method: Method, amount: number) =>
  c.db.prepare('INSERT INTO service_order_payments(id,order_id,kind,method,amount,user_id,at) VALUES(?,?,?,?,?,?,?)').run(c.commandId, id, kind, method, amount, c.user.id, c.now);

registerCommand({
  action: 'order.pay',
  permission: 'cash',
  parse: parseMoney,
  run: (c, d) => {
    const o = mustOrder(c.db, d.id, 'orcamento', 'autorizada', 'execucao', 'concluida');
    check(getLicense().status().usable, 'Licença vencida. Regularize em Gestão > Licença para voltar a receber');
    check(o.paid + d.amount <= o.total, `Falta receber só ${formatBRL(Math.max(0, o.total - o.paid))} desta OS`);
    const before = loadCashBook(c.db, c.user.id);
    saveCashBook(c.db, before, rules(() => recordReceipt(before, c.user.id, { id: c.commandId, method: d.method, amount: d.amount, ref: 'os:' + o.id, reason: `Sinal da OS ${o.number}` }, c.now)), c.user.id);
    pay(c, o.id, 'sinal', d.method, d.amount);
    touch(c.db, o.id, c.now);
    return { number: o.number, paid: o.paid + d.amount };
  },
  entity: osEntity,
  auditDetail: (d) => ({ method: d.method, amount: d.amount }),
});
registerCommand({
  action: 'order.refund',
  permission: 'cancel',
  parse: (v) => ({ ...parseMoney(v), confirmed: obj(v).confirmed === true }),
  run: (c, d) => {
    const o = mustOrder(c.db, d.id, 'orcamento', 'autorizada', 'execucao', 'concluida');
    check(d.amount <= o.paid, `Esta OS tem só ${formatBRL(o.paid)} recebido`);
    check(d.confirmed || d.method === 'dinheiro', 'Confirme a devolução no banco ou na maquininha');
    const before = loadCashBook(c.db, c.user.id);
    saveCashBook(c.db, before, rules(() => recordRefund(before, c.user.id, { id: c.commandId, method: d.method, amount: d.amount, reason: `Devolução do sinal da OS ${o.number}`, ref: 'os:' + o.id }, c.now)), c.user.id);
    pay(c, o.id, 'devolucao', d.method, d.amount);
    touch(c.db, o.id, c.now);
    return { number: o.number, paid: o.paid - d.amount };
  },
  entity: osEntity,
  auditDetail: (d) => ({ method: d.method, amount: d.amount }),
});

registerCommand({
  action: 'order.cancel',
  permission: 'cancel',
  parse: (v) => {
    const reason = obj(v).reason;
    check(typeof reason === 'string' && reason.trim().length >= 3 && reason.length <= 500, 'Informe o motivo do cancelamento');
    return { id: orderId(v), reason: reason.trim() };
  },
  run: ({ db, now }, d) => {
    const o = mustOrder(db, d.id, 'orcamento', 'autorizada', 'execucao', 'concluida');
    check(!pendingReceipts(o).length, 'Confira antes o dinheiro que o técnico recebeu nesta OS');
    check(!o.paid, `Devolva o sinal de ${formatBRL(o.paid)} antes de cancelar`);
    db.prepare("UPDATE service_orders SET status = 'cancelada', cancel_reason = ?, updated_at = ? WHERE id = ?").run(d.reason, now, d.id);
    db.prepare('UPDATE service_order_parts SET separated = 0 WHERE order_id = ?').run(d.id);
    // A reserva cai sozinha; o que já saiu aparece para o estoquista receber de volta.
    return { id: d.id, number: o.number, outside: partsOf(db, o).states.filter((s) => s.out > 0).length };
  },
  entity: osEntity,
  auditDetail: (d) => ({ reason: d.reason }),
});
