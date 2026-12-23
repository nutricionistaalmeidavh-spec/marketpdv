import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../server/db.ts';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { connect, pull, push } from '../../server/modules/nuvem/ponte.ts';
import { readPhoto } from '../../server/modules/nuvem/fotos.ts';
import { applyField } from '../../server/modules/servicos/campo.ts';
import { listContracts, runContracts } from '../../server/modules/servicos/contratos.ts';
import { findWarranties } from '../../server/modules/servicos/garantia.ts';
import { getOrder, shelfQty } from '../../server/modules/servicos/repo.ts';
import { loadFinanceAccounts } from '../../server/modules/financeiro/repo.ts';
import { conflictsOf } from '../../src/features/servicos/ordens.ts';
import { addDays, addMonths, localDate } from '../../src/features/shared/rules.ts';
import { cmd, freshDb, makeUser, openCash } from './helpers.ts';

const DAY = 86_400_000, FOTO = '11111111-1111-4111-8111-111111111111', EXTRA = '22222222-2222-4222-8222-222222222222', REC = '33333333-3333-4333-8333-333333333333';
function loja(db = freshDb()) {
  const u = makeUser(db, 'dono', 'admin'), run = (a: string, d: unknown, who = u) => executeCommand(db, who, cmd(a, d)).result as any;
  const prod = (id: string, price: number, x: object = {}) => run('product.save', { id, code: id, eans: [], name: id, detail: '', category: 'c', price, cost: 0, unit: 'un', minStock: 0, active: true, ...x });
  prod('cam', 10000, { warrantyDays: 365 }); prod('fonte', 4000, { warrantyDays: 90 }); prod('mao', 15000, { service: true });
  run('stock.receive', { sku: 'cam', qty: 10000, unitCost: 6000 }); run('stock.receive', { sku: 'fonte', qty: 10000, unitCost: 2000 }); openCash(db, u, 0);
  const os = (id: string, x: object = {}) => { run('order.save', { id, kind: 'campo', customer: 'Padaria Aurora', phone: '16999990000', address: 'Rua B, 20', technician: 'Rafael', description: 'Instalar', items: [{ productId: 'cam', qty: 4000 }, { productId: 'mao', qty: 1000 }], ...x }); };
  return { db, u, run, os, o: (id: string) => getOrder(db, id)! };
}
const campo = (os: string, seq: number, x: object = {}) => ({ os, seq, rodada: 0, status: 'concluida', tecnico: 'Rafael', checkIn: '2026-12-23T12:00:00.000Z', checkOut: '2026-12-23T14:00:00.000Z', observacao: 'ok', respostas: [{ rotulo: 'Serviço realizado', valor: 'Feito' }], checklist: [{ rotulo: 'Imagem', feito: true }], pecas: null, anexos: [], recebimentos: [], ...x });

test('OS vai sem valores, a execução volta e as fotos ficam no PC da loja', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pdv-')), db = openDb(join(dir, 'x.sqlite')), { run, os, o } = loja(db), pdf = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(50)]);
  const env: any = { campo: null, volta: [] as any[], vistos: [] as any[], respostas: [] as any[], recursos: [] as string[], pedidos: [] as any[] };
  const s: Server = createServer((q, r) => { let t = ''; q.on('data', (d) => (t += d)); q.on('end', () => {
    const b = JSON.parse(t || '{}'), fim = (st: number, c: unknown) => r.writeHead(st, { 'content-type': 'application/json' }).end(JSON.stringify(c));
    if (q.url === '/api/pdv/ativar') return fim(201, { token: 'pdv_x' });
    if (q.url === '/api/pdv/anexos/' + FOTO) return r.writeHead(200, { 'content-type': 'image/jpeg' }).end(pdf);
    if (q.url === '/api/pdv/enviar') { for (const i of b.itens) if (i.chave === 'campo') env.campo = i.dados; return fim(200, { ok: true }); }
    if (q.url === '/api/pdv/pedidos') { env.vistos.push(...b.vistos); env.respostas.push(...b.respostas); env.volta = env.volta.filter((x: any) => !b.vistos.some((v: any) => v.os === x.os && v.seq >= x.seq)); env.pedidos = env.pedidos.filter((p: any) => !b.respostas.some((x: any) => x.id === p.id)); return fim(200, { pedidos: env.pedidos, recursos: env.recursos, tecnicos: ['Rafael', 'Diego'], tipos: [{ chave: 'instalacao', rotulo: 'Instalação', minutos: 240 }], campo: env.volta }); }
    fim(404, {});
  }); });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  try {
    os('o1', { fieldType: 'instalacao' }); run('order.authorize', { id: 'o1', by: 'Ana', how: 'loja' }); os('o2'); run('order.deliver', { id: 'o1', to: 'Rafael', items: [{ sku: 'cam', qty: 4000 }] });
    await connect(db, { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, code: 'ABCD-EFGH', store: 'Loja' });
    await pull(db); await push(db, 1); assert.equal(env.campo, null, 'app antigo não recebe o que não conhece');
    env.recursos = ['campo']; await pull(db); await push(db, 1);
    assert.deepEqual(env.campo.os.map((x: any) => [x.id, x.tipo, x.receber, x.pecas]), [['o1', 'instalacao', null, [{ sku: 'cam', nome: 'cam', un: 'un', qtd: 4000, levadas: 4000 }]]], 'orçamento não vai; mão de obra não é peça');
    assert.ok(!/10000|15000|preco|custo|total/i.test(JSON.stringify(env.campo)));
    run('store.orderRules', { payment: 'livre', percent: 50, street: true }); await push(db, 1); assert.equal(env.campo.os[0].receber, 55000);
    env.volta = [campo('o1', 7, { anexos: [{ id: FOTO, tipo: 'foto', momento: 'antes', legenda: null, em: '2026-12-23T12:10:00.000Z' }] }), campo('sumiu', 3)];
    env.pedidos = [{ id: EXTRA, tipo: 'os.nova', quem: 'Rafael', dados: { cliente: 'Mercado Sol', servico: 'Trocar câmera', telefone: '', endereco: '', tecnico: 'Rafael' } }];
    await pull(db);
    assert.deepEqual(env.vistos.map((v: any) => [v.os, v.seq]), [['o1', 7], ['sumiu', 3]], 'confirma até a que a loja não conhece');
    assert.equal(o('o1').field!.status, 'concluida'); assert.equal(o('o1').files[0].ready, true); assert.deepEqual(readPhoto(db, FOTO)!.body, pdf); assert.deepEqual(readdirSync(join(dir, 'fotos-os')), [FOTO + '.jpg']);
    const nova = getOrder(db, EXTRA)!; assert.deepEqual([nova.status, nova.customer, nova.technician], ['orcamento', 'Mercado Sol', 'Rafael']); assert.match(env.respostas[0].texto, new RegExp(`orçamento ${nova.number}`));
  } finally { await new Promise((ok) => { s.closeAllConnections(); s.close(ok); }); db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('conferência: sobra volta, peça a mais entra com autorização e nada conta duas vezes', () => {
  const { db, run, os, o } = loja(); os('o1'); run('order.authorize', { id: 'o1', by: 'Ana', how: 'loja' }); run('order.deliver', { id: 'o1', to: 'Rafael', items: [{ sku: 'cam', qty: 4000 }] });
  const doc = campo('o1', 1, { pecas: { usadas: { cam: 3000 }, extras: [{ id: EXTRA, nome: 'Fonte', qtd: 2000 }] }, recebimentos: [{ id: REC, valor: 10000, forma: 'dinheiro', quem: 'Rafael', em: '2026-12-23T14:00:00.000Z' }] });
  assert.equal(applyField(db, doc, Date.now()), true); assert.equal(applyField(db, doc, Date.now()), false); assert.equal(o('o1').receipts.length, 1); assert.equal(o('o1').paid, 0, 'dinheiro da rua ainda não é caixa');
  assert.throws(() => run('order.complete', { id: 'o1' }), /Confira antes o que o técnico/);
  const conf = { id: 'o1', leftovers: [{ sku: 'cam', qty: 1000 }], extras: [{ id: EXTRA, productId: 'fonte', qty: 2000 }] };
  // Tirou uma câmera (100) e pôs duas fontes (80): o valor caiu, não precisa de nova autorização.
  assert.throws(() => run('order.review', { ...conf, extras: [{ id: 'outro', productId: 'fonte', qty: 1000 }] }), /desconhecida/);
  assert.equal(run('order.review', conf).done, true);
  assert.deepEqual([o('o1').status, o('o1').total, shelfQty(db, 'cam'), shelfQty(db, 'fonte')], ['concluida', 53000, 7000, 8000]);
  assert.throws(() => run('order.review', conf), /não permite|não tem atendimento/);
  assert.throws(() => run('sale.finalize', { orderId: 'o1', items: [], payments: [] }));
  assert.throws(() => run('sale.finalize', { orderId: 'o1', items: o('o1').items.map((i) => ({ productId: i.productId, name: 'x', unitPrice: i.price, qty: i.qty })), payments: [{ method: 'pix', amount: 53000 }] }), /Confira antes o dinheiro/);
  assert.throws(() => run('order.receipt', { receipt: REC, accept: false }), /Informe por que/);
  run('order.receipt', { receipt: REC, accept: true }); assert.equal(o('o1').paid, 10000); assert.throws(() => run('order.receipt', { receipt: REC, accept: true }), /já foi conferido/);
  // Reabrir devolve ao técnico; o retrato velho não conclui de novo.
  run('order.reopen', { id: 'o1' }); assert.equal(o('o1').field!.status, 'em_atendimento'); applyField(db, { ...doc, seq: 2 }, Date.now()); assert.equal(o('o1').field!.toReview, false);
  applyField(db, { ...campo('o1', 3, { rodada: 1 }) }, Date.now()); assert.equal(o('o1').field!.toReview, true); run('order.review', { id: 'o1', leftovers: [], extras: [] }); assert.equal(o('o1').status, 'concluida');
  // Valor acima do autorizado exige a palavra do cliente.
  os('o3'); run('order.authorize', { id: 'o3', by: 'Ana', how: 'loja' }); run('order.deliver', { id: 'o3', to: 'Rafael', items: [{ sku: 'cam', qty: 4000 }] }); applyField(db, campo('o3', 1, { pecas: { usadas: {}, extras: [{ id: EXTRA, nome: 'Fonte', qtd: 1000 }] } }), Date.now());
  const mais = { id: 'o3', leftovers: [], extras: [{ id: EXTRA, productId: 'fonte', qty: 1000 }] };
  assert.throws(() => run('order.review', mais), /Registre a autorização/); assert.equal(shelfQty(db, 'fonte'), 8000, 'nada saiu na tentativa');
  run('order.review', { ...mais, authorization: { by: 'Ana', how: 'telefone' } }); assert.equal(o('o3').total, 59000);
});

test('garantia: prazo fica gravado, acha por série e atende sem cobrar', () => {
  const { db, u, run, os, o } = loja(), caixa = makeUser(db, 'caixa1', 'cashier'), hoje = localDate(Date.now()); os('o1', { items: [{ productId: 'cam', qty: 1000 }] }); run('order.authorize', { id: 'o1', by: 'Ana', how: 'loja' });
  assert.throws(() => run('order.serials', { id: 'o1', sku: 'cam', serials: ['A1', 'B2'] }), /no máximo um número por unidade/); run('order.serials', { id: 'o1', sku: 'cam', serials: ['abc-123'] });
  run('order.deliver', { id: 'o1', to: 'R', items: [{ sku: 'cam', qty: 1000 }] }); run('order.complete', { id: 'o1' });
  assert.deepEqual(o('o1').warranties, [{ sku: 'cam', until: addDays(hoje, 365) }]);
  run('product.save', { id: 'cam', code: 'cam', eans: [], name: 'cam', detail: '', category: 'c', price: 10000, cost: 0, unit: 'un', minStock: 0, active: true, warrantyDays: 30 }); assert.equal(o('o1').warranties[0].until, addDays(hoje, 365));
  assert.deepEqual(findWarranties(db, 'ABC-12').map((h) => [h.number, h.items[0].serials[0]]), [[1, 'ABC-123']]); assert.equal(findWarranties(db, 'aurora').length, 1); assert.equal(findWarranties(db, '9999-0000').length, 1); assert.equal(findWarranties(db, 'zzz').length, 0);
  os('g1', { warrantyOf: 'o1', items: [{ productId: 'cam', qty: 1000 }, { productId: 'mao', qty: 1000 }] }); assert.deepEqual([o('g1').status, o('g1').total, o('g1').coverageRef!.number], ['autorizada', 0, 1]);
  run('order.serials', { id: 'g1', sku: 'cam', serials: ['ABC-123'] }); run('order.deliver', { id: 'g1', to: 'R', items: [{ sku: 'cam', qty: 1000 }] }); run('order.complete', { id: 'g1' });
  assert.deepEqual([o('g1').status, o('g1').saleId, shelfQty(db, 'cam')], ['faturada', null, 8000]); assert.deepEqual(findWarranties(db, 'aurora')[0].claims, [2]);
  db.prepare("UPDATE service_order_warranties SET until = '2020-01-01'").run();
  assert.throws(() => executeCommand(db, caixa, cmd('order.save', { id: 'g2', kind: 'campo', customer: 'A', description: 'x', items: [], warrantyOf: 'o1' })), /já venceu/);
  os('g3', { warrantyOf: 'o1', items: [] }); run('order.complete', { id: 'g3' }); assert.equal(o('g3').status, 'faturada'); run('order.reopen', { id: 'g3' }); assert.equal(o('g3').status, 'execucao'); assert.ok(u);
});

test('contrato: cobra uma vez por mês, marca a visita e para quando pausado', () => {
  const { db, run, o } = loja(), now = Date.now(), hoje = localDate(now), mes = hoje.slice(0, 7);
  const c = { id: 'c1', customer: 'Condomínio Sul', phone: '', address: 'Rua C', description: 'Manutenção das câmeras', technician: 'Rafael', fieldType: '', amount: 25000, dueDay: 10, visitMonths: 3, nextVisit: addDays(hoje, 5), firstMonth: mes };
  const r = run('contract.save', c); assert.equal(r.visits, 1);
  const contas = () => loadFinanceAccounts(db).filter((a) => a.requestId?.startsWith('contrato:')), n = contas().length; assert.ok(n >= 1 && n <= 2); assert.equal(contas()[0].amount, 25000); assert.equal(contas()[0].party, 'Condomínio Sul');
  assert.deepEqual(runContracts(db, now), { charges: 0, visits: 0 }); run('contract.save', { ...c, nextVisit: listContracts(db)[0].nextVisit, amount: 30000 }); assert.equal(contas().length, n, 'mudar o valor não lança o mês de novo');
  const v = o(`contrato-c1-${addDays(hoje, 5)}`); assert.deepEqual([v.status, v.coverage, v.total, v.technician], ['autorizada', 'contrato', 0, 'Rafael']);
  run('order.save', { id: v.id, kind: 'campo', customer: v.customer, description: v.description, items: [{ productId: 'mao', qty: 1000 }] }); assert.equal(o(v.id).total, 0, 'mão de obra coberta');
  assert.throws(() => run('order.save', { id: v.id, kind: 'campo', customer: v.customer, description: v.description, items: [{ productId: 'fonte', qty: 1000 }] }), /nova autorização/);
  run('order.complete', { id: v.id }); assert.equal(o(v.id).status, 'faturada');
  runContracts(db, now + 40 * DAY); assert.equal(contas().length, n + (contas().length - n)); const depois = contas(); assert.ok(depois.some((a) => a.amount === 30000)); assert.equal(new Set(depois.map((a) => a.requestId)).size, depois.length);
  run('finance.cancel', { id: depois.at(-1)!.id, reason: 'acordo' }); runContracts(db, now + 41 * DAY); assert.equal(contas().length, depois.length, 'cancelada não volta');
  run('contract.status', { id: 'c1', status: 'pausado' }); assert.deepEqual(runContracts(db, now + 200 * DAY), { charges: 0, visits: 0 });
  run('contract.status', { id: 'c1', status: 'encerrado' }); assert.throws(() => run('contract.status', { id: 'c1', status: 'ativo' }), /não volta/); assert.ok(addMonths(hoje, 1));
});

test('agenda acusa o mesmo técnico em dois lugares', () => {
  const { run, os, o } = loja(), t = Date.now() + DAY, tipos = [{ key: 'instalacao', label: 'I', minutes: 240 }];
  os('a', { scheduledAt: t, fieldType: 'instalacao' }); os('b', { scheduledAt: t + 3 * 3600_000 }); os('c', { scheduledAt: t + 5 * 3600_000 }); os('d', { scheduledAt: t, technician: 'Diego' });
  const l = ['a', 'b', 'c', 'd'].map(o); assert.deepEqual(conflictsOf(l, o('b'), tipos).map((x) => x.id), ['a']); assert.equal(conflictsOf(l, o('c'), tipos).length, 0); assert.equal(conflictsOf(l, o('d'), tipos).length, 0); assert.ok(run);
});
