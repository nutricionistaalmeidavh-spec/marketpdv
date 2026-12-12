import type { Cents } from './money.ts';
import type { CartLine, Discount, Product, Sale } from './types.ts';

export const NO_DISCOUNT: Discount = { kind: 'value', cents: 0 };

export function newSale(number: number): Sale {
  return { number, customer: 'Consumidor final', lines: [], discount: NO_DISCOUNT };
}

export function addItem(sale: Sale, productId: string, qty = 1): Sale {
  if (qty <= 0) return sale;
  const existing = sale.lines.find((l) => l.productId === productId);
  const lines = existing
    ? sale.lines.map((l) => (l.productId === productId ? { ...l, qty: l.qty + qty } : l))
    : [...sale.lines, { productId, qty }];
  return { ...sale, lines };
}

/** Define a quantidade; zero ou menos remove o item. */
export function setQty(sale: Sale, productId: string, qty: number): Sale {
  if (qty <= 0) return removeItem(sale, productId);
  const old=sale.lines.find(l=>l.productId===productId);
  if(!old||old.qty===qty)return sale;
  return { ...sale, lines: sale.lines.map((l) => (l.productId === productId ? { ...l, qty } : l)) };
}

export function removeItem(sale: Sale, productId: string): Sale {
  if(!sale.lines.some(l=>l.productId===productId))return sale;
  return { ...sale, lines: sale.lines.filter((l) => l.productId !== productId) };
}

export function setDiscount(sale: Sale, discount: Discount): Sale {
  if(sale.discount.kind==='value'&&discount.kind==='value'&&sale.discount.cents===discount.cents)return sale;
  if(sale.discount.kind==='percent'&&discount.kind==='percent'&&sale.discount.percent===discount.percent)return sale;
  return { ...sale, discount };
}

export interface Totals {
  itemCount: number;
  subtotal: Cents;
  discount: Cents;
  total: Cents;
}

export function lineSubtotal(line: CartLine, product: Product): Cents {
  return Math.round(product.price * Math.round(line.qty * 1000) / 1000);
}

export function computeTotals(sale: Sale, catalog: Map<string, Product>): Totals {
  let subtotal = 0;
  let itemCount = 0;
  for (const line of sale.lines) {
    const p = catalog.get(line.productId);
    if (!p) continue;
    subtotal += lineSubtotal(line, p);
    itemCount += line.qty;
  }
  const raw =
    sale.discount.kind === 'value'
      ? sale.discount.cents
      : Math.round((subtotal * sale.discount.percent) / 100);
  const discount = Math.min(Math.max(raw, 0), subtotal);
  return { itemCount, subtotal, discount, total: subtotal - discount };
}

/** Troco em dinheiro; null se o valor recebido não cobre o total. */
export function change(total: Cents, received: Cents): Cents | null {
  return received >= total ? received - total : null;
}
