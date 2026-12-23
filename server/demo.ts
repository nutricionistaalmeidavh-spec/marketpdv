// Loja fictícia para demonstração: 45 dias de movimento feitos pelos mesmos comandos do dia a dia.
// Só roda com MARKETPDV_DEMO=1 e em banco vazio. Nomes, telefones e valores são inventados.
import { randomUUID } from 'node:crypto';
import { transaction, type Db } from './db.ts';
import { insertUser, userCount } from './auth.ts';
import { executeCommand } from './commands.ts';
import './commands/index.ts';
import { applyField } from './modules/servicos/campo.ts';
import { getOrder } from './modules/servicos/repo.ts';
import { addDays, localDate } from '../src/features/shared/rules.ts';
import { DEMO_PASSWORD } from '../src/features/edicao/demonstracao.ts';

export const isDemo = () => process.env.MARKETPDV_DEMO === '1';
const DAY = 86_400_000, HOUR = 3_600_000;
const PARTS: [string, string, string, number, number, number, number][] = [
  // id, nome, categoria, preço, custo, estoque inicial, mínimo
  ['cam-bullet', 'Câmera Bullet Full HD', 'Câmeras', 18990, 9800, 90, 10], ['cam-dome', 'Câmera Dome Full HD', 'Câmeras', 17990, 9200, 60, 10], ['cam-ip', 'Câmera IP 4 MP', 'Câmeras', 38990, 22500, 18, 5],
  ['dvr-8', 'DVR 8 canais', 'Gravadores', 54990, 33000, 18, 4], ['nvr-16', 'NVR 16 canais', 'Gravadores', 119900, 78000, 4, 2], ['hd-1tb', 'HD 1 TB para gravação', 'Gravadores', 42990, 28900, 40, 5],
  ['fonte-5a', 'Fonte 12 V 5 A', 'Acessórios', 5990, 2700, 70, 10], ['cabo-100', 'Cabo coaxial 100 m', 'Cabos', 18900, 11200, 45, 6], ['conector', 'Conector BNC (par)', 'Acessórios', 690, 210, 400, 100], ['nobreak', 'Nobreak 600 VA', 'Energia', 38900, 26500, 9, 10], ['fechadura', 'Fechadura biométrica', 'Acesso', 89900, 56000, 5, 2],
];
const SERVICES: [string, string, number][] = [['svc-inst', 'Instalação de câmera (por ponto)', 12000], ['svc-grav', 'Instalação e configuração de gravador', 18000], ['svc-visita', 'Visita técnica', 8000], ['svc-hora', 'Hora de manutenção', 9500]];
const CLIENTS = ['Padaria Aurora', 'Mercado Bom Dia', 'Clínica Vida', 'Oficina Central', 'Condomínio Ipê', 'Farmácia Boa Vista', 'Escola Girassol', 'Pousada do Lago'];

export function seedDemo(db: Db, now = Date.now()): boolean {
  if (userCount(db)) return false;
  transaction(db, () => {
    const start = now - 45 * DAY, today = localDate(now), owner = insertUser(db, { name: 'Marina Alves', username: 'dona', password: DEMO_PASSWORD, role: 'admin' });
    const cashier = insertUser(db, { name: 'Ana Lima', username: 'caixa', password: DEMO_PASSWORD, role: 'cashier' }), stock = insertUser(db, { name: 'Léo Rocha', username: 'estoque', password: DEMO_PASSWORD, role: 'cashier' });
    const run = (at: number, action: string, data: unknown, who = owner) => executeCommand(db, who, { commandId: randomUUID(), action, data }, { now: at }).result as any;
    run(start, 'user.permissions', { id: stock.id, permissions: ['picking'] });
    run(start, 'store.configure', { edition: 'servicos', name: 'Loja Demonstração', niche: 'cftv' });
    run(start, 'store.orderRules', { payment: 'entrada', percent: 30, street: true });
    for (const [n, [id, name, category, price, cost, qty, min]] of PARTS.entries()) {
      run(start, 'product.save', { id, code: String(101 + n), eans: [], name, detail: '', category, price, cost, unit: 'un', minStock: min * 1000, active: true, warrantyDays: 365 });
      run(start, 'stock.receive', { sku: id, qty: qty * 1000, unitCost: cost });
    }
    for (const [n, [id, name, price]] of SERVICES.entries()) run(start, 'product.save', { id, code: String(901 + n), eans: [], name, detail: '', category: 'Serviços', price, cost: 0, unit: 'un', minStock: 0, active: true, service: true, warrantyDays: 90 });
    for (const [n, name] of CLIENTS.entries()) run(start, 'customer.save', { id: 'cli-' + n, name, cpf: '', phone: `(16) 90000-00${10 + n}`, addresses: [`Rua Exemplo, ${100 + n * 10}, Centro`], creditLimit: 100000, active: true });
    run(start, 'technician.save', { name: 'Rafael Nunes', serviceBps: 1000, partsBps: 200 }); run(start, 'technician.save', { name: 'Diego Prado', serviceBps: 1200, partsBps: 0 });
    run(start, 'seller.save', { name: 'Ana Lima', rateBps: 100, userId: cashier.id, active: true });

    const price = new Map([...PARTS.map((p) => [p[0], p[3]] as const), ...SERVICES.map((s) => [s[0], s[2]] as const)]);
    const sell = (at: number, items: [string, number][], method: string, who = cashier) => run(at, 'sale.finalize', { items: items.map(([productId, q]) => ({ productId, name: productId, unitPrice: price.get(productId), qty: q * 1000 })), discount: 0, payments: [{ method, amount: items.reduce((n, [id, q]) => n + price.get(id)! * q, 0) }] }, who);
    let n = 0;
    const order = (created: number, client: number, technician: string, description: string, items: [string, number][], x: { at?: number | null; type?: string; kind?: string; equipment?: string } = {}) => {
      const id = `demo-os-${++n}`;
      run(created, 'order.save', { id, kind: x.kind ?? 'campo', customer: CLIENTS[client], phone: `(16) 90000-00${10 + client}`, address: x.kind === 'bancada' ? '' : `Rua Exemplo, ${100 + client * 10}, Centro`, equipment: x.equipment ?? '', technician, description, scheduledAt: x.at ?? null, fieldType: x.type ?? 'instalacao', items: items.map(([productId, q]) => ({ productId, qty: q * 1000 })) });
      return id;
    };
    const parts = (id: string) => getOrder(db, id)!.items.filter((i) => !i.productId.startsWith('svc-')).map((i) => ({ sku: i.productId, qty: i.qty }));
    const authorize = (at: number, id: string, how = 'whatsapp') => run(at, 'order.authorize', { id, by: getOrder(db, id)!.customer, how, exception: true });
    const deliver = (at: number, id: string) => { const items = parts(id); if (items.length) run(at, 'order.deliver', { id, to: getOrder(db, id)!.technician || 'Bancada', items }, stock); };
    const charge = (at: number, id: string, method: string) => { const o = getOrder(db, id)!; run(at, 'sale.finalize', { orderId: id, customer: o.customer, items: o.items.map((i) => ({ productId: i.productId, name: i.productId, unitPrice: i.price, qty: i.qty })), discount: o.discount, payments: [{ method, amount: o.total - o.paid }, ...(o.paid ? [{ method: 'adiantamento', amount: o.paid }] : [])] }); };

    // Movimento passado: balcão todo dia útil e uma OS completa a cada quatro dias.
    const counter: [string, number][][] = [[['cam-bullet', 1], ['conector', 2]], [['fonte-5a', 1]], [['conector', 6]], [['cabo-100', 1], ['conector', 4]], [['hd-1tb', 1]], [['cam-dome', 1]], [['fonte-5a', 2], ['conector', 2]]], methods = ['pix', 'dinheiro', 'debito', 'credito'];
    const jobs: [string, [string, number][]][] = [['Instalação de 4 câmeras com gravador', [['cam-bullet', 4], ['dvr-8', 1], ['hd-1tb', 1], ['svc-inst', 4], ['svc-grav', 1]]], ['Troca de fonte e revisão', [['fonte-5a', 1], ['svc-visita', 1]]], ['Mais 2 câmeras no estacionamento', [['cam-dome', 2], ['cabo-100', 1], ['svc-inst', 2]]]];
    for (let d = 44; d >= 1; d--) {
      const day = Date.parse(addDays(today, -d) + 'T09:00:00-03:00');
      if (new Date(day).getUTCDay() === 0) continue;
      run(day, 'cash.open', { opening: 20000 }, cashier); run(day, 'cash.open', { opening: 0 });
      for (let k = 0; k < 2 + (d % 3); k++) sell(day + (k + 1) * HOUR, counter[(d + k) % counter.length], methods[(d + k) % 4]);
      if (d % 4 === 0) { const [text, items] = jobs[(d / 4) % jobs.length], id = order(day + HOUR, d % CLIENTS.length, d % 8 ? 'Diego Prado' : 'Rafael Nunes', text, items, { at: day + 2 * HOUR }); if (d % 12 === 0) run(day + HOUR, 'order.discount', { id, discount: 5000 }); authorize(day + HOUR, id); deliver(day + 2 * HOUR, id); run(day + 6 * HOUR, 'order.complete', { id }); charge(day + 7 * HOUR, id, methods[(d / 4) % 4]); }
      const cash = Number((db.prepare("SELECT s.opening + COALESCE((SELECT SUM(CASE WHEN m.kind = 'estorno' THEN -m.amount ELSE m.amount END) FROM cash_moves m WHERE m.shift_id = s.id AND m.method = 'dinheiro'), 0) AS c FROM cash_shifts s WHERE s.terminal = ? AND s.closed_at IS NULL").get(cashier.id) as { c: number }).c);
      run(day + 9 * HOUR, 'cash.close', { counted: d === 6 ? cash - 1500 : cash }, cashier);
      const own = Number((db.prepare("SELECT COALESCE((SELECT SUM(m.amount) FROM cash_moves m WHERE m.shift_id = s.id AND m.method = 'dinheiro'), 0) AS c FROM cash_shifts s WHERE s.terminal = ? AND s.closed_at IS NULL").get(owner.id) as { c: number }).c);
      run(day + 9 * HOUR, 'cash.close', { counted: own });
    }

    // Hoje: uma OS em cada situação. Os horários respeitam a hora em que a demonstração foi aberta.
    const recent = now - 2 * HOUR, next = (days: number, hour: number) => Date.parse(`${addDays(today, days)}T${String(hour).padStart(2, '0')}:00:00-03:00`);
    run(recent, 'cash.open', { opening: 20000 }); run(recent, 'cash.open', { opening: 20000 }, cashier); sell(recent + HOUR / 2, counter[0], 'pix'); sell(recent + HOUR, counter[3], 'dinheiro');
    order(recent, 1, '', 'Trocar gravador e revisar 6 câmeras', [['dvr-8', 1], ['svc-visita', 1], ['svc-grav', 1]], { type: 'troca_gravador' });
    order(recent, 6, 'Diego Prado', 'Controle de acesso na secretaria', [['fechadura', 1], ['svc-hora', 2]], { at: next(3, 9) });
    const booked = order(recent, 2, 'Diego Prado', 'Instalar 3 câmeras IP na recepção', [['cam-ip', 3], ['cabo-100', 1], ['svc-inst', 3]], { at: next(1, 9) });
    run(recent, 'order.pay', { id: booked, method: 'pix', amount: 60000 }); authorize(recent, booked);
    const review = order(now - DAY, 0, 'Rafael Nunes', 'Mais 4 câmeras e gravador novo', [['cam-bullet', 4], ['dvr-8', 1], ['svc-inst', 4]], { at: now - 5 * HOUR });
    authorize(now - DAY, review); deliver(now - 6 * HOUR, review);
    applyField(db, { os: review, seq: 1, rodada: 0, status: 'concluida', tecnico: 'Rafael Nunes', checkIn: new Date(now - 5 * HOUR).toISOString(), checkOut: new Date(now - 2 * HOUR).toISOString(), observacao: 'Cliente pediu orçamento para o portão', respostas: [{ rotulo: 'Quantidade de câmeras', valor: '3' }, { rotulo: 'Serviço realizado', valor: 'Instaladas 3 câmeras. A quarta fica para depois da reforma.' }], checklist: [{ rotulo: 'Imagem de todas as câmeras conferida', feito: true }, { rotulo: 'Gravação testada', feito: true }], pecas: { usadas: { 'cam-bullet': 3000, 'dvr-8': 1000 }, extras: [{ id: randomUUID(), nome: 'Fonte 12 V 5 A', qtd: 1000 }] }, anexos: [], recebimentos: [{ id: randomUUID(), forma: 'pix', valor: 50000, quem: 'Rafael Nunes', em: new Date(now - 2 * HOUR).toISOString() }] }, now - 2 * HOUR);
    const bench = order(now - 2 * DAY, 3, 'Rafael Nunes', 'Gravador não liga', [['fonte-5a', 1], ['svc-hora', 1]], { kind: 'bancada', equipment: 'DVR 8 canais, série DEMO-0001, com fonte' });
    authorize(now - 2 * DAY, bench, 'telefone'); deliver(now - DAY, bench); run(now - 3 * HOUR, 'order.complete', { id: bench });

    run(recent, 'contract.save', { id: 'demo-contrato', customer: CLIENTS[4], phone: '(16) 90000-0014', address: 'Rua Exemplo, 140, Centro', description: 'Manutenção preventiva das câmeras', technician: 'Diego Prado', fieldType: 'manutencao', amount: 45000, dueDay: 10, firstMonth: addDays(today.slice(0, 8) + '28', 5).slice(0, 7), visitMonths: 1, nextVisit: addDays(today, 7) });
    for (const [kind, category, name, party, amount, due] of [['pagar', 'operacional', 'Aluguel', 'Imobiliária Exemplo', 280000, 0], ['pagar', 'operacional', 'Energia', 'Companhia de energia', 64200, 5], ['pagar', 'mercadoria', 'Câmeras, 2ª parcela', 'Distribuidora Exemplo', 189000, 9], ['receber', 'outras_receitas', 'Projeto aprovado', CLIENTS[7], 120000, 12]] as const) run(recent, 'finance.accountCreate', { kind, category, name, party, amount, due: addDays(today, due), competence: addDays(today, due) });
  });
  return true;
}
