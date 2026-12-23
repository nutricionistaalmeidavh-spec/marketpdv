/** Ordem de serviço da loja: regras puras, usadas pelo servidor e pela tela. */
import { check, isInt, isText } from '../shared/rules.ts';

export type OrderStatus = 'aberta' | 'concluida' | 'faturada' | 'cancelada';
export const ORDER_LABEL: Record<OrderStatus, string> = { aberta: 'Aberta', concluida: 'Pronta para cobrar', faturada: 'Cobrada', cancelada: 'Cancelada' };

/** Quantidade em milésimos, como no resto do sistema. O preço vem sempre do catálogo. */
export interface OrderItem { productId: string; qty: number }

export interface ServiceOrder {
  id: string;
  number: number;
  status: OrderStatus;
  customer: string;
  phone: string;
  technician: string;
  description: string;
  items: OrderItem[];
  saleId: string | null;
  saleNumber: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface OrderInput {
  id: string;
  customer: string;
  phone: string;
  technician: string;
  description: string;
  items: OrderItem[];
  done: boolean;
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function validateOrder(v: unknown): OrderInput {
  check(v && typeof v === 'object' && !Array.isArray(v), 'Ordem de serviço inválida');
  const d = v as Record<string, unknown>;
  check(isText(d.id, 64), 'Ordem de serviço inválida');
  const o = { id: d.id, customer: text(d.customer), phone: text(d.phone), technician: text(d.technician), description: text(d.description), done: d.done === true };
  check(isText(o.customer, 120), 'Informe o cliente');
  check(o.phone.length <= 30, 'Telefone muito longo');
  check(o.technician.length <= 80, 'Nome do técnico muito longo');
  check(isText(o.description, 1000), 'Descreva o serviço');
  check(Array.isArray(d.items) && d.items.length <= 100, 'Itens inválidos');
  const items = (d.items as unknown[]).map((raw) => {
    const i = (raw ?? {}) as Record<string, unknown>;
    check(isText(i.productId, 64) && isInt(i.qty, 1, 1_000_000_000), 'Item ou quantidade inválida');
    return { productId: i.productId, qty: i.qty };
  });
  check(new Set(items.map((i) => i.productId)).size === items.length, 'Item repetido na ordem');
  check(!o.done || items.length > 0, 'Inclua peças ou serviços antes de concluir');
  return { ...o, items };
}

export const orderTotal = (items: readonly OrderItem[], price: (id: string) => number | undefined) =>
  items.reduce((n, i) => n + Math.round(((price(i.productId) ?? 0) * i.qty) / 1000), 0);
