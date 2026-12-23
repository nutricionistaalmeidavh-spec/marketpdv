/** Ordem de serviço da loja: regras puras, usadas pelo servidor e pela tela. */
import { check, isInt, isText, MAX_CENTS } from '../shared/rules.ts';

export type OrderStatus = 'orcamento' | 'autorizada' | 'execucao' | 'concluida' | 'faturada' | 'cancelada';
export type OrderKind = 'campo' | 'bancada';
export const ORDER_LABEL: Record<OrderStatus, string> = {
  orcamento: 'Orçamento', autorizada: 'Autorizada', execucao: 'Em execução', concluida: 'Pronta para cobrar', faturada: 'Quitada', cancelada: 'Cancelada',
};
export const KIND_LABEL: Record<OrderKind, string> = { campo: 'No cliente', bancada: 'Bancada' };
/** Situações em que a peça fica guardada para a OS. */
export const RESERVING: readonly OrderStatus[] = ['autorizada', 'execucao'];

export const AUTH_HOW = { loja: 'Na loja', telefone: 'Por telefone', whatsapp: 'Pelo WhatsApp', assinatura: 'Assinatura no papel' } as const;
export type AuthHow = keyof typeof AUTH_HOW;

/** Quantidade em milésimos; preço unitário combinado, em centavos. */
export interface OrderItem { productId: string; qty: number; price: number }
export interface OrderPart { sku: string; separated: number; taken: number; returned: number }
export interface OrderMove { kind: 'saida' | 'volta'; person: string; items: { sku: string; qty: number }[]; userName: string; at: number }

export interface ServiceOrder {
  id: string;
  number: number;
  kind: OrderKind;
  status: OrderStatus;
  customer: string;
  phone: string;
  address: string;
  equipment: string;
  technician: string;
  description: string;
  scheduledAt: number | null;
  items: OrderItem[];
  total: number;
  /** Sinal recebido e ainda não devolvido. */
  paid: number;
  auth: { at: number; by: string; how: AuthHow; total: number } | null;
  parts: OrderPart[];
  moves: OrderMove[];
  saleId: string | null;
  saleNumber: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface Authorization { by: string; how: AuthHow; exception: boolean }
export interface OrderInput {
  id: string;
  kind: OrderKind;
  customer: string;
  phone: string;
  address: string;
  equipment: string;
  technician: string;
  description: string;
  scheduledAt: number | null;
  items: { productId: string; qty: number }[];
  /** Obrigatória quando o valor de uma OS já autorizada aumenta. */
  authorization: Authorization | null;
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const MAX_QTY = 100_000_000;

export function validateAuthorization(v: unknown): Authorization {
  const d = (v ?? {}) as Record<string, unknown>;
  const by = text(d.by);
  check(isText(by, 120), 'Informe quem autorizou');
  check(typeof d.how === 'string' && Object.hasOwn(AUTH_HOW, d.how), 'Informe como foi autorizado');
  return { by, how: d.how as AuthHow, exception: d.exception === true };
}

export function validateOrder(v: unknown): OrderInput {
  check(v && typeof v === 'object' && !Array.isArray(v), 'Ordem de serviço inválida');
  const d = v as Record<string, unknown>;
  check(isText(d.id, 64), 'Ordem de serviço inválida');
  check(d.kind === 'campo' || d.kind === 'bancada', 'Escolha onde o serviço será feito');
  const o = { id: d.id, kind: d.kind as OrderKind, customer: text(d.customer), phone: text(d.phone), address: text(d.address), equipment: text(d.equipment), technician: text(d.technician), description: text(d.description) };
  check(isText(o.customer, 120), 'Informe o cliente');
  check(o.phone.length <= 30, 'Telefone muito longo');
  check(o.address.length <= 200, 'Endereço muito longo');
  check(o.equipment.length <= 200, 'Descrição do aparelho muito longa');
  check(o.kind !== 'bancada' || o.equipment, 'Informe o aparelho deixado na loja');
  check(o.technician.length <= 80, 'Nome do técnico muito longo');
  check(isText(o.description, 1000), 'Descreva o serviço');
  const scheduledAt = d.scheduledAt ?? null;
  check(scheduledAt === null || isInt(scheduledAt, 1, 8.64e15), 'Data agendada inválida');
  const items = validateLines(d.items, 'productId').map(({ key, qty }) => ({ productId: key, qty }));
  return { ...o, scheduledAt, items, authorization: d.authorization ? validateAuthorization(d.authorization) : null };
}

/** Lista [{sku|productId, qty}] sem repetição. */
export function validateLines(v: unknown, field: 'sku' | 'productId'): { key: string; qty: number }[] {
  check(Array.isArray(v) && v.length <= 100, 'Itens inválidos');
  const out = (v as unknown[]).map((raw) => {
    const i = (raw ?? {}) as Record<string, unknown>;
    check(isText(i[field], 64) && isInt(i.qty, 1, MAX_QTY), 'Item ou quantidade inválida');
    return { key: i[field] as string, qty: i.qty };
  });
  check(new Set(out.map((i) => i.key)).size === out.length, 'Item repetido na ordem');
  return out;
}

export const lineValue = (price: number, qty: number) => Math.round((price * qty) / 1000);
export function orderTotal(items: readonly OrderItem[]): number {
  const n = items.reduce((s, i) => s + lineValue(i.price, i.qty), 0);
  check(n <= MAX_CENTS, 'Total da OS acima do limite');
  return n;
}

export interface OrderRules { payment: 'livre' | 'entrada' | 'total'; percent: number }
export const DEFAULT_RULES: OrderRules = { payment: 'livre', percent: 50 };
export const PAYMENT_RULE_LABEL: Record<OrderRules['payment'], string> = {
  livre: 'Autorizar sem pagamento', entrada: 'Exigir entrada', total: 'Exigir pagamento total',
};
export function validateRules(v: unknown): OrderRules {
  const d = (v ?? {}) as Record<string, unknown>;
  check(typeof d.payment === 'string' && Object.hasOwn(PAYMENT_RULE_LABEL, d.payment), 'Escolha a regra de pagamento');
  check(isInt(d.percent, 1, 100), 'Entrada deve ficar entre 1% e 100%');
  return { payment: d.payment as OrderRules['payment'], percent: d.percent };
}
/** Quanto precisa estar pago para autorizar. */
export const requiredToAuthorize = (r: OrderRules, total: number) => (r.payment === 'livre' ? 0 : r.payment === 'total' ? total : Math.ceil((total * r.percent) / 100));

export interface PartState { sku: string; needed: number; separated: number; out: number; /** Ainda a entregar: fica reservado. */ left: number }
/** Situação das peças: pedido, separado e fora da loja. `isPart` diz quais itens têm estoque. */
export function partStates(o: Pick<ServiceOrder, 'items' | 'parts'>, isPart: (id: string) => boolean): PartState[] {
  const parts = new Map(o.parts.map((p) => [p.sku, p]));
  const rows = o.items.filter((i) => isPart(i.productId)).map((i) => ({ sku: i.productId, needed: i.qty }));
  for (const p of o.parts) if (p.taken > p.returned && !rows.some((r) => r.sku === p.sku)) rows.push({ sku: p.sku, needed: 0 });
  return rows.map(({ sku, needed }) => {
    const p = parts.get(sku);
    const out = p ? p.taken - p.returned : 0;
    const left = Math.max(0, needed - out);
    return { sku, needed, separated: Math.min(p?.separated ?? 0, left), out, left };
  });
}

export const qtyText = (milli: number) => String(milli / 1000).replace('.', ',');
