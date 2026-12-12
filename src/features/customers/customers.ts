/**
 * Clientes (CPF opcional, telefone, endereços), limite e saldo de fiado, histórico de compras
 * e cupom por texto/WhatsApp (link wa.me, envio manual). Portado de POSPDV server/customers.js.
 */
import { check, isDate, isInt, isText } from '../shared/rules.ts';
import { cpfValid } from '../payments/pix.ts';

export interface Customer {
  id: string;
  name: string;
  cpf: string;
  phone: string;
  addresses: string[];
  /** Limite de fiado em centavos; 0 = sem fiado. */
  creditLimit: number;
  active: boolean;
}

export interface Receivable {
  id: string;
  customerId: string;
  saleId: string;
  amount: number;
  paid: number;
  due: string;
  createdAt: number;
}

export function validateCustomer(c: Customer, all: readonly Customer[]): Customer {
  check(isText(c.id, 64) && isText(c.name, 120), 'Nome do cliente obrigatório');
  const cpf = (c.cpf ?? '').replace(/\D/g, '');
  check(!cpf || cpfValid(cpf), 'CPF inválido');
  check(!cpf || !all.some((o) => o.id !== c.id && o.cpf === cpf), 'CPF já cadastrado');
  const phone = (c.phone ?? '').replace(/\D/g, '');
  check(!phone || /^\d{10,13}$/.test(phone), 'Telefone inválido');
  check(Array.isArray(c.addresses) && c.addresses.length <= 5 && c.addresses.every((a) => isText(a, 200)), 'Endereço inválido');
  check(isInt(c.creditLimit), 'Limite inválido');
  return { ...c, name: c.name.trim(), cpf, phone, addresses: c.addresses.map((a) => a.trim()), active: c.active !== false };
}

export const openBalance = (rs: readonly Receivable[], customerId: string) =>
  rs.filter((r) => r.customerId === customerId).reduce((n, r) => n + r.amount - r.paid, 0);

/** Lança o fiado respeitando o limite do cliente. */
export function addReceivable(rs: readonly Receivable[], customer: Customer, p: { id: string; saleId: string; amount: number; due: string }, now: number): Receivable[] {
  if (rs.some((r) => r.id === p.id)) return [...rs];
  check(customer.active && customer.creditLimit > 0, 'Cliente sem fiado liberado');
  check(isInt(p.amount, 1) && isDate(p.due), 'Fiado inválido');
  check(openBalance(rs, customer.id) + p.amount <= customer.creditLimit, 'Limite de fiado excedido');
  return [...rs, { id: p.id, customerId: customer.id, saleId: p.saleId, amount: p.amount, paid: 0, due: p.due, createdAt: now }];
}

/** Recebimento parcial ou total, quitando do vencimento mais antigo para o mais novo. */
export function settle(rs: readonly Receivable[], customerId: string, amount: number): { receivables: Receivable[]; applied: { id: string; amount: number }[] } {
  check(isInt(amount, 1) && amount <= openBalance(rs, customerId), 'Valor maior que o saldo devedor');
  let left = amount;
  const applied: { id: string; amount: number }[] = [];
  const ordered = [...rs].filter((r) => r.customerId === customerId && r.paid < r.amount).sort((a, b) => a.due.localeCompare(b.due));
  const pay = new Map<string, number>();
  for (const r of ordered) {
    if (!left) break;
    const take = Math.min(left, r.amount - r.paid);
    pay.set(r.id, take);
    applied.push({ id: r.id, amount: take });
    left -= take;
  }
  return { receivables: rs.map((r) => (pay.has(r.id) ? { ...r, paid: r.paid + pay.get(r.id)! } : r)), applied };
}

export const overdue = (rs: readonly Receivable[], today: string) => rs.filter((r) => r.paid < r.amount && r.due < today);

/** Link para enviar o cupom por WhatsApp (o operador confirma o envio no app). */
export function whatsappLink(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, '');
  check(/^\d{10,13}$/.test(digits), 'Telefone inválido');
  const full = digits.length <= 11 ? '55' + digits : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}
