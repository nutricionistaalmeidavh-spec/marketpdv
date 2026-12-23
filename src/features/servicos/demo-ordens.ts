/** Demonstração sem servidor: mesmas situações, com regras simplificadas. */
import { orderTotal, partStates, type OrderItem, type OrderStatus, type ServiceOrder } from './ordens.ts';
import type { Product } from '../../domain/types.ts';

const HOUR = 3600_000;
const seed: [number, OrderStatus, string, string, string, [string, number][], number, number, number][] = [
  // número, situação, cliente, técnico, serviço, itens, horas até o agendamento, sinal, peças já retiradas
  [1046, 'orcamento', 'Mercado Bom Dia', '', 'Trocar gravador e revisar 6 câmeras', [['p05', 1], ['p20', 2]], 0, 0, 0],
  [1044, 'autorizada', 'Clínica Vida', 'Diego', 'Instalar fechadura biométrica na recepção', [['p17', 1], ['p20', 1]], 3, 20000, 0],
  [1043, 'execucao', 'Oficina Central', 'Rafael', 'Nobreak para o gravador', [['p12', 1], ['p19', 1]], -1, 0, 1],
  [1042, 'concluida', 'Padaria Aurora', 'Rafael', 'Instalação de 4 câmeras com gravador', [['p01', 4], ['p05', 1], ['p08', 1], ['p19', 4]], -26, 50000, 1],
];
export function demoOrders(catalog: ReadonlyMap<string, Product>, now = Date.now()): ServiceOrder[] {
  return seed.map(([number, status, customer, technician, description, lines, hours, paid, taken]) => {
    const items: OrderItem[] = lines.map(([productId, n]) => ({ productId, qty: n * 1000, price: catalog.get(productId)?.price ?? 0 })), total = orderTotal(items);
    return {
      id: 'demo-' + number, number, kind: 'campo', status, customer, phone: '', address: '', equipment: '', technician, description, scheduledAt: hours ? now + hours * HOUR : null, items, discount: 0, total, paid,
      auth: status === 'orcamento' ? null : { at: now - 48 * HOUR, by: customer, how: 'whatsapp', total },
      parts: taken ? items.filter((i) => !catalog.get(i.productId)?.service).map((i) => ({ sku: i.productId, separated: 0, taken: i.qty, returned: 0 })) : [], moves: [],
      fieldType: '', coverage: '', coverageRef: null, completedAt: null, field: null, receipts: [], files: [], serials: [], warranties: [],
      saleId: null, saleNumber: null, createdAt: now, updatedAt: now,
    };
  });
}

export function demoRun(list: ServiceOrder[], action: string, d: any, catalog: ReadonlyMap<string, Product>): ServiceOrder[] {
  const now = Date.now(), old = list.find((o) => o.id === d.id), change = (p: Partial<ServiceOrder>) => list.map((o) => (o.id === d.id ? { ...o, ...p, updatedAt: now } : o));
  if (action === 'order.save') {
    const items: OrderItem[] = d.items.map((i: { productId: string; qty: number }) => ({ ...i, price: old?.items.find((x) => x.productId === i.productId)?.price ?? catalog.get(i.productId)?.price ?? 0 }));
    const { authorization: _a, ...f } = d, next = { ...f, items, total: orderTotal(items, old?.discount) };
    return old ? change(next) : [{ ...next, number: Math.max(0, ...list.map((o) => o.number)) + 1, status: 'orcamento', discount: 0, paid: 0, auth: null, parts: [], moves: [], fieldType: '', coverage: '', coverageRef: null, completedAt: null, field: null, receipts: [], files: [], serials: [], warranties: [], saleId: null, saleNumber: null, createdAt: now, updatedAt: now }, ...list];
  }
  if (!old) throw new Error('Ordem de serviço não encontrada');
  const states = partStates(old, (id) => !catalog.get(id)?.service);
  switch (action) {
    case 'order.authorize':
      if (!old.items.length) throw new Error('Inclua peças ou serviços antes de autorizar');
      return change({ status: 'autorizada', auth: { at: now, by: d.by, how: d.how, total: old.total } });
    case 'order.deliver': return change({ status: 'execucao', parts: states.map((s) => ({ sku: s.sku, separated: 0, taken: s.needed, returned: 0 })), moves: [{ kind: 'saida', person: d.to, items: d.items, userName: 'Demonstração', at: now }, ...old.moves] });
    case 'order.complete':
      if (states.some((s) => s.left)) throw new Error('Falta retirar peças do estoque');
      return change({ status: 'concluida' });
    case 'order.reopen': return change({ status: 'execucao' });
    case 'order.discount': return change({ discount: d.discount, total: orderTotal(old.items, d.discount) });
    case 'order.pay': return change({ paid: old.paid + d.amount });
    case 'order.refund': return change({ paid: old.paid - d.amount });
    case 'order.cancel':
      if (old.paid) throw new Error('Devolva o sinal antes de cancelar');
      return change({ status: 'cancelada' });
    default: throw new Error('Disponível só com o servidor da loja');
  }
}
