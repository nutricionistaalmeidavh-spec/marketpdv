import { formatBRL } from '../../domain/money.ts';
import { lineValue, qtyText, type ServiceOrder } from './ordens.ts';

/** Texto do orçamento ou da OS para o cliente. O envio é manual, pelo WhatsApp da loja. */
export function quoteText(o: ServiceOrder, store: string, name: (id: string) => string): string {
  const head = o.status === 'orcamento' ? `Orçamento ${o.number}` : `Ordem de serviço ${o.number}`;
  return [`*${store}*`, head, '', o.description, ...(o.equipment ? [`Aparelho: ${o.equipment}`] : []), '', ...o.items.map((i) => `${qtyText(i.qty)} x ${name(i.productId)}: ${formatBRL(lineValue(i.price, i.qty))}`), '',
    ...(o.discount ? [`Desconto: ${formatBRL(-o.discount)}`] : []), `*Total: ${formatBRL(o.total)}*`, ...(o.paid ? [`Já pago: ${formatBRL(o.paid)}`, `Falta: ${formatBRL(o.total - o.paid)}`] : []), ...(o.status === 'orcamento' ? ['', 'Para autorizar, responda esta mensagem.'] : [])].join('\n').replace(/\u00a0/g, ' ');
}
export function quoteLink(o: ServiceOrder, store: string, name: (id: string) => string): string | null {
  const d = o.phone.replace(/\D/g, '');
  if (d.length < 10 || !o.items.length) return null;
  return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(quoteText(o, store, name))}`;
}
