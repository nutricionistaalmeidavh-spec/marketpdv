/**
 * Cancelamento com motivo e devolução/troca de venda concluída, proporcional ao que foi pago
 * (desconto e promoções rateados por item). Portado de POSPDV src/returns-model.js e server/sales-returns.js.
 */
import { allocateCents, check, isText, proportion, sum } from '../shared/rules.ts';

export interface SoldItem { id: string; sku: string; name: string; unit: 'un' | 'kg'; qty: number; total: number; promoDiscount?: number }
export interface SoldSale {
  id: string;
  status: 'paga' | 'cancelada';
  items: SoldItem[];
  /** Desconto geral da venda (fora das promoções). */
  discount: number;
  /** Total cobrado, sem taxas de cartão repassadas. */
  total: number;
  returns: { id: string; lines: { itemId: string; qty: number }[]; amount: number }[];
}

export const CANCEL_REASONS = ['Desistência do cliente', 'Erro de digitação', 'Pagamento recusado', 'Outro'] as const;

/** Cancelar venda inteira exige motivo (auditoria registra quem e quando). */
export function validateCancel(reason: string): string {
  check(isText(reason, 500), 'Informe o motivo do cancelamento');
  return reason.trim();
}

/** Valor líquido de cada item depois do desconto geral rateado. */
export function itemNet(sale: SoldSale): number[] {
  const gross = sale.items.map((i) => i.total - (i.promoDiscount ?? 0));
  const disc = allocateCents(gross, Math.min(sale.discount, sum(gross)));
  const net = gross.map((v, i) => v - disc[i]);
  const extra = sale.total - sum(net);
  if (extra) {
    const share = allocateCents(net.some(Boolean) ? net : sale.items.map(() => 1), Math.abs(extra));
    return net.map((v, i) => v + Math.sign(extra) * share[i]);
  }
  return net;
}

export interface ReturnPreview { lines: { itemId: string; sku: string; name: string; qty: number; amount: number; restock: boolean }[]; amount: number }

/** Prévia da devolução: valor proporcional à quantidade devolvida, sem ultrapassar o saldo devolvível. */
export function returnPreview(sale: SoldSale, requested: { itemId: string; qty: number; restock?: boolean }[]): ReturnPreview {
  check(sale.status === 'paga', 'Só é possível devolver venda paga');
  check(requested.length > 0 && new Set(requested.map((r) => r.itemId)).size === requested.length, 'Selecione os itens a devolver');
  const net = itemNet(sale);
  const lines = requested.map((r) => {
    const idx = sale.items.findIndex((i) => i.id === r.itemId);
    const it = sale.items[idx];
    check(it && Number.isSafeInteger(r.qty) && r.qty > 0, 'Quantidade inválida');
    if (it.unit === 'un') check(r.qty % 1000 === 0, 'Produto unitário exige quantidade inteira');
    const prev = sum(sale.returns.flatMap((x) => x.lines.filter((l) => l.itemId === it.id).map((l) => l.qty)));
    check(prev + r.qty <= it.qty, `Quantidade acima do saldo devolvível de ${it.name}`);
    const amount = proportion(net[idx], prev + r.qty, it.qty) - proportion(net[idx], prev, it.qty);
    return { itemId: it.id, sku: it.sku, name: it.name, qty: r.qty, amount, restock: r.restock === true };
  });
  return { lines, amount: sum(lines.map((l) => l.amount)) };
}

/** Troca: devolve itens e usa o crédito na nova venda; diferença positiva é cobrada, negativa é estornada. */
export function exchangeBalance(returned: number, newSaleTotal: number): { toPay: number; toRefund: number } {
  const d = newSaleTotal - returned;
  return { toPay: Math.max(0, d), toRefund: Math.max(0, -d) };
}
