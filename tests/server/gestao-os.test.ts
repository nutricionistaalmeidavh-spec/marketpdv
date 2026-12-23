import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { executeCommand, requestApproval } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { APPROVAL_MS, decideApproval, pendingApprovals, readApproval } from '../../server/approvals.ts';
import { applyRequest } from '../../server/modules/nuvem/pedidos.ts';
import { snapshot } from '../../server/modules/nuvem/retrato.ts';
import { coveredCosts, orderProfit, profitReport, technicianPay } from '../../server/modules/servicos/lucro.ts';
import { getOrder } from '../../server/modules/servicos/repo.ts';
import { createLicense } from '../../server/modules/licenca/licenca.ts';
import { setLicense } from '../../server/modules/licenca/instancia.ts';
import { mayCharge } from '../../server/modules/pagamentos/liberado.ts';
import { setSetting } from '../../server/db.ts';
import { buildDre } from '../../src/features/financeiro/dre.ts';
import { exportCsv, previewImport } from '../../src/features/catalog/csv.ts';
import { validateStore } from '../../src/features/edicao/edicao.ts';
import { NICHES, starterId } from '../../src/features/edicao/ramos.ts';
import { loadCatalog } from '../../server/modules/p1/repo.ts';
import { cmd, freshDb, makeUser, openCash, startServer } from './helpers.ts';

function loja() {
  const db = freshDb(), u = makeUser(db, 'dono', 'admin'), ana = makeUser(db, 'ana', 'cashier'), run = (a: string, d: unknown, who = u) => executeCommand(db, who, cmd(a, d)).result as any;
  const prod = (id: string, price: number, x: object = {}) => run('product.save', { id, code: id, eans: [], name: id, detail: '', category: 'c', price, cost: 0, unit: 'un', minStock: 0, active: true, ...x });
  prod('cam', 10000); prod('mao', 15000, { service: true, cost: 1000 }); prod('cabo', 2000);
  run('stock.receive', { sku: 'cam', qty: 10000, unitCost: 6000 }); run('stock.receive', { sku: 'cabo', qty: 10000, unitCost: 500 }); openCash(db, u); openCash(db, ana);
  const os = (id: string, x: object = {}, who = u) => run('order.save', { id, kind: 'campo', customer: 'Padaria', technician: 'Rafael', description: 'Instalar', items: [{ productId: 'cam', qty: 2000 }, { productId: 'mao', qty: 1000 }], ...x }, who);
  const o = (id: string) => getOrder(db, id)!, pronta = (id: string) => { run('order.authorize', { id, by: 'Ana', how: 'loja' }); run('order.deliver', { id, to: 'Rafael', items: o(id).items.filter((i) => i.productId !== 'mao').map((i) => ({ sku: i.productId, qty: i.qty })) }); run('order.complete', { id }); };
  const cobrar = (id: string, extra: any[] = [], more = 0) => { const x = o(id), items = [...x.items.map((i) => ({ productId: i.productId, name: i.productId, unitPrice: i.price, qty: i.qty })), ...extra], total = items.reduce((n, i) => n + (i.unitPrice * i.qty) / 1000, 0) - x.discount - more; return run('sale.finalize', { orderId: id, items, discount: x.discount + more, payments: [{ method: 'dinheiro', amount: total }] }); };
  return { db, u, ana, run, prod, os, o, pronta, cobrar };
}

test('desconto na OS: vale na cobrança, só aumenta depois de autorizada e exige permissão', () => {
  const { ana, run, os, o, pronta, cobrar } = loja(); os('a');
  assert.throws(() => run('order.discount', { id: 'a', discount: 5000 }, ana), /precisa de aprovação/);
  assert.throws(() => run('order.discount', { id: 'a', discount: 35000 }), /menor que o valor/);
  run('order.discount', { id: 'a', discount: 5000 }); assert.deepEqual([o('a').total, o('a').discount], [30000, 5000]);
  os('a', { items: [{ productId: 'cam', qty: 1000 }] }); assert.equal(o('a').total, 5000, 'mudar itens mantém o desconto');
  os('a', { items: [{ productId: 'cabo', qty: 1000 }] }); assert.deepEqual([o('a').total, o('a').discount], [0, 2000], 'nunca fica negativo');
  os('a'); run('order.discount', { id: 'a', discount: 5000 }); pronta('a');
  assert.throws(() => run('order.discount', { id: 'a', discount: 1000 }), /só pode aumentar/);
  assert.throws(() => run('sale.finalize', { orderId: 'a', items: o('a').items.map((i) => ({ productId: i.productId, name: 'x', unitPrice: i.price, qty: i.qty })), discount: 0, payments: [{ method: 'dinheiro', amount: 35000 }] }), /desconto combinado na OS mudou/);
  assert.equal(cobrar('a').total, 30000);
});
test('caixa cobra OS com desconto já aprovado sem pedir de novo', () => {
  const { db, ana, run, os, o, pronta } = loja(); os('a'); run('order.discount', { id: 'a', discount: 5000 }); pronta('a');
  const items = o('a').items.map((i) => ({ productId: i.productId, name: 'x', unitPrice: i.price, qty: i.qty })), pagar = (discount: number) => executeCommand(db, ana, cmd('sale.finalize', { orderId: 'a', items, discount, payments: [{ method: 'dinheiro', amount: 35000 - discount }] }));
  assert.throws(() => pagar(6000), /Desconto exige aprovação/); assert.equal((pagar(5000).result as any).total, 30000);
});

test('comissão do técnico: serviço e peça com percentuais próprios, depois do desconto', () => {
  const { db, run, os, pronta, cobrar } = loja(), tudo = () => technicianPay(db, 0, Date.now() + 1000);
  run('technician.save', { name: 'rafael', serviceBps: 1000, partsBps: 200 }); assert.throws(() => run('technician.save', { name: 'RAFAEL', serviceBps: 0, partsBps: 0 }), /já está na lista/);
  os('a'); run('order.discount', { id: 'a', discount: 3500 }); pronta('a'); assert.equal(tudo().length, 0, 'só quando cobra');
  const v = cobrar('a', [{ productId: 'cabo', name: 'cabo', unitPrice: 2000, qty: 1000 }]);
  // 370,00 bruto com 35,00 de desconto: serviço 150,00 - 14,19 e peças 200,00 - 18,92; o cabo do balcão não é da OS.
  assert.deepEqual([tudo()[0].service, tudo()[0].parts, tudo()[0].amount], [13581, 18108, 1358 + 362]);
  assert.throws(() => db.exec('UPDATE technician_commissions SET amount_cents = 1'), /imutável/);
  run('technician.save', { id: (db.prepare('SELECT id FROM technicians').get() as any).id, name: 'Rafael', serviceBps: 5000, partsBps: 5000 }); assert.equal(tudo()[0].amount, 1720, 'mudar o percentual não muda o passado');
  // Devolveu uma câmera: estorna só peça. Depois o resto.
  run('sale.return', { saleId: v.id, reason: 'defeito', lines: [{ itemId: '1', qty: 1000, restock: true }], confirmed: true }); assert.equal(tudo()[0].service, 13581); assert.equal(tudo()[0].parts, 9054); assert.equal(tudo()[0].amount, 1720 - 181);
  run('sale.return', { saleId: v.id, reason: 'tudo', lines: [{ itemId: '1', qty: 1000, restock: true }, { itemId: '2', qty: 1000 }], confirmed: true }); assert.deepEqual([tudo()[0].service, tudo()[0].parts, tudo()[0].amount], [0, 0, 0]);
});
test('cancelar a venda estorna e cobrar de novo lança de novo', () => {
  const { db, run, os, pronta, cobrar } = loja(), total = () => technicianPay(db, 0, Date.now() + 1000)[0].amount; run('technician.save', { name: 'Rafael', serviceBps: 1000, partsBps: 0 });
  os('a'); pronta('a'); const v = cobrar('a'); assert.equal(total(), 1500); run('sale.cancel', { saleId: v.id, reason: 'erro', externalConfirmed: true }); assert.equal(total(), 0); cobrar('a'); assert.equal(total(), 1500);
});

test('lucro da OS usa o custo real das peças que saíram, menos o que voltou', () => {
  const { db, run, os, o, pronta, cobrar } = loja(); run('technician.save', { name: 'Rafael', serviceBps: 1000, partsBps: 0 }); os('a');
  assert.deepEqual(orderProfit(db, o('a')), { value: 35000, parts: 12000, labor: 1000, commission: 1500, profit: 20500, missingCost: false, estimated: true });
  run('order.discount', { id: 'a', discount: 3500 }); pronta('a'); run('stock.receive', { sku: 'cam', qty: 50000, unitCost: 9000 });
  const antes = orderProfit(db, o('a')); cobrar('a', [{ productId: 'cabo', name: 'cabo', unitPrice: 2000, qty: 1000 }]);
  const p = orderProfit(db, o('a')); assert.equal(p.parts, 12000, 'compra nova mais cara não muda a OS que já saiu'); assert.equal(p.value, 13581 + 18108, 'o cabo vendido junto não conta'); assert.equal(p.profit, p.value - 12000 - 1000 - 1358); assert.ok(antes.estimated && !p.estimated);
  assert.deepEqual(profitReport(db, 0, Date.now() + 1000).map((r) => [r.number, r.technician]), [[1, 'Rafael']]);
});
test('peça sem custo avisa; garantia vira prejuízo na OS e linha própria na DRE', () => {
  const { db, run, prod, os, o, pronta, cobrar } = loja(); prod('velha', 5000); os('v', { items: [{ productId: 'velha', qty: 1000 }] }); assert.equal(orderProfit(db, o('v')).missingCost, true);
  prod('cam', 10000, { warrantyDays: 90 }); os('a'); pronta('a'); cobrar('a');
  os('g', { warrantyOf: 'a', items: [{ productId: 'cam', qty: 1000 }] }); run('order.deliver', { id: 'g', to: 'Rafael', items: [{ sku: 'cam', qty: 1000 }] }); run('order.complete', { id: 'g' });
  assert.deepEqual([orderProfit(db, o('g')).value, orderProfit(db, o('g')).profit], [0, -6000]);
  const c = coveredCosts(db, 0, Date.now() + 1000); assert.deepEqual(c.map((x) => x.cost), [6000]);
  const d = buildDre({ sales: [], accounts: [], covered: c, period: { from: c[0].date, to: c[0].date } }); assert.equal(d.result, -6000); assert.equal(d.lines.find((l) => l.id === 'garantia')!.value, -6000);
  assert.equal(buildDre({ sales: [], accounts: [], covered: c, period: { from: '2020-01-01', to: '2020-01-31' } }).lines.some((l) => l.id === 'garantia'), false);
});

test('aprovação à distância vale para a operação exata, uma vez, da mesma pessoa e por 30 minutos', () => {
  const { db, ana, u, run, os, o } = loja(); os('a'); os('b');
  const d = { id: 'a', discount: 5000 }, faz = (data: object, request: string, who = ana, now = Date.now()) => executeCommand(db, who, cmd('order.discount', { ...data, approval: { request } }), { now });
  assert.throws(() => requestApproval(db, u, { action: 'order.discount', data: d }), /não precisa mais/);
  const r = requestApproval(db, ana, { action: 'order.discount', data: d }); assert.equal(requestApproval(db, ana, { action: 'order.discount', data: d }).id, r.id, 'tocar de novo não duplica');
  assert.deepEqual(r.detail.at(-1), ['Fica por', 'R$ 300,00'.replace(' ', r.detail.at(-1)![1][2])]);
  assert.throws(() => faz(d, r.id), /não vale mais/, 'sem resposta não passa');
  assert.equal(decideApproval(db, { id: r.id, accept: true, note: '', who: 'Marina' }, Date.now()), 'Aprovado'); assert.throws(() => decideApproval(db, { id: r.id, accept: false, note: '', who: 'x' }, Date.now()), /já tinha sido respondido/);
  assert.throws(() => faz({ ...d, discount: 5001 }, r.id), /não vale mais/); assert.throws(() => faz({ ...d, id: 'b' }, r.id), /não vale mais/); assert.throws(() => faz(d, r.id, makeUser(db, 'bia', 'cashier')), /não vale mais/); assert.throws(() => faz(d, r.id, ana, Date.now() + APPROVAL_MS), /não vale mais/);
  faz(d, r.id); assert.equal(o('a').discount, 5000); assert.equal((db.prepare("SELECT approved_by FROM audit_log WHERE action = 'order.discount'").get() as any).approved_by, 'Marina (celular)');
  run('order.discount', { id: 'a', discount: 0 }); assert.throws(() => faz(d, r.id), /não vale mais/, 'só uma vez');
  const n = requestApproval(db, ana, { action: 'order.discount', data: { id: 'b', discount: 100 } }); assert.throws(() => decideApproval(db, { id: n.id, accept: true, note: '', who: 'x' }, Date.now() + APPROVAL_MS), /venceu/); assert.equal(readApproval(db, n.id, ana.id, Date.now() + APPROVAL_MS).status, 'vencido'); assert.throws(() => readApproval(db, n.id, u.id, Date.now()), /não encontrado/);
});
test('se a operação falhar, a aprovação continua valendo', () => {
  const { db, ana, u, run } = loja(), data = { items: [{ productId: 'cam', name: 'cam', unitPrice: 10000, qty: 1000 }], discount: 1000, payments: [{ method: 'dinheiro', amount: 9000 }] }, r = requestApproval(db, ana, { action: 'sale.finalize', data }); decideApproval(db, { id: r.id, accept: true, note: '', who: 'Marina' }, Date.now());
  run('cash.close', { counted: 0 }, ana); const c = randomUUID(), go = () => executeCommand(db, ana, { commandId: c, action: 'sale.finalize', data: { ...data, approval: { request: r.id } } });
  assert.throws(go, /caixa|turno/i); assert.equal(readApproval(db, r.id, ana.id, Date.now()).status, 'aprovado'); openCash(db, ana); const a = go().result as any; assert.deepEqual(go(), { result: a, replayed: true }, 'reenviar não vende de novo'); assert.ok(u);
});

test('dono autoriza e dá desconto pelo celular; se a loja mudou o orçamento, precisa ver de novo', async () => {
  const { db, ana, run, os, o } = loja(), resp = (id: string) => db.prepare('SELECT accepted, reply FROM cloud_inbox WHERE id = ?').get(id) as any, pede = (tipo: string, dados: object) => { const id = randomUUID(); applyRequest(db, { id, tipo, quem: 'Marina', dados }, Date.now()); return resp(id); };
  run('store.orderRules', { payment: 'entrada', percent: 50, street: false }); os('a');
  setSetting(db, 'cloud.link', { url: 'http://x', token: 't', since: 1 }); assert.equal((await snapshot(db, Date.now(), 1) as any).aprovacoes, undefined, 'app antigo não recebe o que não conhece');
  setSetting(db, 'cloud.info', { recursos: ['aprovar'], tecnicos: [], tipos: [] }); const ped = requestApproval(db, ana, { action: 'order.discount', data: { id: 'a', discount: 100 } }), s = await snapshot(db, Date.now(), 1) as any;
  assert.deepEqual([s.os.lista[0].orcamento.lucro, s.os.lista[0].orcamento.falta, s.os.lista[0].orcamento.itens.length], [22000, 17500, 2]); assert.deepEqual(s.aprovacoes.itens.map((x: any) => [x.id, x.quem]), [[ped.id, 'ANA']]);
  assert.equal(pede('aprovacao', { aprovacao: ped.id, aceito: false, motivo: 'muito' }).accepted, 1); assert.deepEqual([readApproval(db, ped.id, ana.id, Date.now()).status, readApproval(db, ped.id, ana.id, Date.now()).note], ['recusado', 'muito']); assert.equal(pendingApprovals(db, Date.now()).length, 0);
  const antes = { total: 35000, desconto: 0 };
  assert.match(pede('os.autorizar', { os: 'a', por: 'Paulo', como: 'telefone', antes: { total: 1, desconto: 0 } }).reply, /mudou na loja/);
  assert.equal(pede('os.desconto', { os: 'a', desconto: 5000, antes }).accepted, 1); assert.equal(o('a').total, 30000);
  const depois = { total: 30000, desconto: 5000 }; assert.match(pede('os.autorizar', { os: 'a', por: 'Paulo', como: 'telefone', antes: depois }).reply, /exige pagamento antes/); assert.equal(o('a').status, 'orcamento');
  assert.equal(pede('os.autorizar', { os: 'a', por: 'Paulo', como: 'telefone', semPagamento: true, antes: depois }).accepted, 1); assert.deepEqual([o('a').status, o('a').auth!.by], ['autorizada', 'Paulo']);
  assert.match(pede('os.autorizar', { os: 'a', por: 'Paulo', como: 'telefone', antes: depois }).reply, /não está mais em orçamento/); assert.match(pede('os.desconto', { os: 'zz', desconto: 1, antes }).reply, /não existe/);
});

test('licença vencida bloqueia antes de cobrar, mas não perde pagamento já feito', () => {
  const { db, u, run, os } = loja(), key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' }), venda = { items: [{ productId: 'cam', name: 'cam', unitPrice: 10000, qty: 1000 }], payments: [{ method: 'pix', amount: 10000 }] };
  os('a'); let t = Date.now(); setLicense(createLicense({ dir: mkdtempSync(join(tmpdir(), 'lic-')), key, required: true, trialDays: 15, now: () => t, send: (async () => { throw Error('sem rede'); }) as never }));
  try {
    mayCharge(db, 'x'); t += 16 * 86_400_000;
    assert.throws(() => mayCharge(db, 'x'), /Licença vencida/); assert.throws(() => run('sale.finalize', venda), /Licença vencida/); assert.throws(() => run('order.pay', { id: 'a', method: 'dinheiro', amount: 100 }), /Licença vencida/);
    const id = randomUUID(); db.prepare("INSERT INTO checkout_pix(id,user_id,amount,txid,status,created_at,expires_at) VALUES(?,?,10000,'t','pago',1,2)").run(id, u.id); mayCharge(db, id);
    assert.ok(executeCommand(db, u, { commandId: id, action: 'sale.finalize', data: venda }).result);
    run('order.cancel', { id: 'a', reason: 'desistiu' }); run('cash.close', { counted: 0 });
  } finally { setLicense(null); }
});

test('rotas: lucro só com permissão, aprovação só com o app ligado', async () => {
  const s = await startServer(), dono = s.client(), caixa = s.client();
  try {
    await dono.post('/api/auth/setup', { name: 'Dono', username: 'dono', password: 'senha-forte-123' }); makeUser(s.db, 'ana', 'cashier'); await caixa.post('/api/auth/login', { username: 'ana', password: 'senha-forte-123' });
    assert.equal((await caixa.get('/api/orders/profit?de=2026-01-01&ate=2026-12-31')).status, 403); assert.deepEqual((await dono.get('/api/orders/profit?de=2026-01-01&ate=2026-12-31')).body, { rows: [] }); assert.equal((await dono.get('/api/orders/profit?id=x')).status, 400);
    assert.deepEqual((await caixa.get('/api/approvals')).body, { on: false }); assert.match((await caixa.post('/api/approvals', { action: 'order.discount', data: {} })).body.error, /não está ligado/); assert.equal((await s.client().get('/api/approvals')).status, 401);
  } finally { await s.close(); }
});

test('ramo da loja: serviços de partida são válidos e o CSV leva serviço e garantia', () => {
  assert.deepEqual(validateStore({ edition: 'servicos', name: 'L', niche: 'solar' }), { edition: 'servicos', name: 'L', niche: 'solar' }); assert.deepEqual(validateStore({ edition: 'mercado', name: 'L', niche: 'solar' }), { edition: 'mercado', name: 'L' }); assert.throws(() => validateStore({ edition: 'servicos', name: 'L', niche: 'x' }));
  const { db, run } = loja(); for (const [k, n] of Object.entries(NICHES)) for (const [i, name] of n.services.entries()) run('product.save', { ...starterId(k as 'cftv', i), eans: [], name, detail: '', category: 'Serviços', price: 100, cost: 0, unit: 'un', minStock: 0, active: true, service: true, warrantyDays: 90 });
  const csv = exportCsv(loadCatalog(db)), l = previewImport(csv, []); assert.equal(l.filter((x) => x.error).length, 0); assert.equal(l.find((x) => x.product!.id === 'ramo-solar-1')!.product!.service, true); assert.equal(l.find((x) => x.product!.id === 'ramo-solar-1')!.product!.warrantyDays, 90);
  assert.match(previewImport('codigo;nome;categoria;preco;servico;garantia_dias\n1;Visita;s;100;sim;x\n', [])[0].error!, /Garantia/);
});
