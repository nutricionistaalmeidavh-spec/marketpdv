/** Ordem de serviço da loja: regras puras, usadas pelo servidor e pela tela. */
import { check, isDate, isInt, isText, MAX_CENTS } from '../shared/rules.ts';

export type OrderStatus = 'orcamento' | 'autorizada' | 'execucao' | 'concluida' | 'faturada' | 'cancelada';
export type OrderKind = 'campo' | 'bancada';
export const ORDER_LABEL: Record<OrderStatus, string> = {
  orcamento: 'Orçamento', autorizada: 'Autorizada', execucao: 'Em execução', concluida: 'Pronta para cobrar', faturada: 'Quitada', cancelada: 'Cancelada',
};
export const KIND_LABEL: Record<OrderKind, string> = { campo: 'No cliente', bancada: 'Bancada' };
/** Situações em que a peça fica guardada para a OS. */
export const RESERVING: readonly OrderStatus[] = ['autorizada', 'execucao'];

export const AUTH_HOW = { loja: 'Na loja', telefone: 'Por telefone', whatsapp: 'Pelo WhatsApp', assinatura: 'Assinatura no papel', garantia: 'Garantia', contrato: 'Contrato' } as const;
export type AuthHow = keyof typeof AUTH_HOW;

/** O que a pessoa escolhe; garantia e contrato o sistema preenche. */
export const AUTH_CHOICES: readonly AuthHow[] = ['loja', 'telefone', 'whatsapp', 'assinatura'];
export type Coverage = '' | 'garantia' | 'contrato';
export const COVERAGE_LABEL: Record<Exclude<Coverage, ''>, string> = { garantia: 'Em garantia', contrato: 'Contrato' };

export type FieldStatus = 'aberta' | 'agendada' | 'em_deslocamento' | 'em_atendimento' | 'concluida' | 'cancelada';
export const FIELD_LABEL: Record<FieldStatus, string> = { aberta: 'No celular, sem data', agendada: 'No celular do técnico', em_deslocamento: 'Técnico a caminho', em_atendimento: 'Em atendimento', concluida: 'Técnico concluiu', cancelada: 'Cancelada' };
/** O que veio do celular. Quantidades em milésimos. */
export interface FieldReport {
  status: FieldStatus; technician: string; checkIn: number | null; checkOut: number | null; note: string;
  answers: { label: string; value: string }[]; checklist: { label: string; done: boolean }[];
  used: Record<string, number>; extras: { id: string; name: string; qty: number }[];
  /** Falta alguém da loja conferir sobras, peças a mais e o serviço. */
  toReview: boolean;
}
export interface StreetReceipt { id: string; method: 'dinheiro' | 'pix' | 'credito' | 'debito'; amount: number; person: string; at: number; accepted: boolean | null }
export interface OrderFile { id: string; kind: 'foto' | 'assinatura'; moment: string; caption: string; at: number; ready: boolean }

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
  /** Desconto combinado, em centavos. Já está fora do total. */
  discount: number;
  total: number;
  /** Sinal recebido e ainda não devolvido. */
  paid: number;
  auth: { at: number; by: string; how: AuthHow; total: number } | null;
  parts: OrderPart[];
  moves: OrderMove[];
  /** Tipo de atendimento no app do técnico. */
  fieldType: string;
  coverage: Coverage;
  /** OS de origem (garantia) ou contrato. */
  coverageRef: { id: string; number: number } | null;
  completedAt: number | null;
  field: FieldReport | null;
  receipts: StreetReceipt[];
  files: OrderFile[];
  serials: { sku: string; serial: string }[];
  warranties: { sku: string; until: string }[];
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
  fieldType: string;
  /** Id da OS original, quando é atendimento em garantia. */
  warrantyOf: string | null;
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
  const fieldType = text(d.fieldType);
  check(fieldType.length <= 40, 'Tipo de atendimento inválido');
  check(d.warrantyOf == null || isText(d.warrantyOf, 64), 'OS de origem inválida');
  return { ...o, scheduledAt, fieldType, warrantyOf: (d.warrantyOf as string | null | undefined) ?? null, items, authorization: d.authorization ? validateAuthorization(d.authorization) : null };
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
export function orderTotal(items: readonly OrderItem[], discount = 0): number {
  const n = items.reduce((s, i) => s + lineValue(i.price, i.qty), 0);
  check(n <= MAX_CENTS, 'Total da OS acima do limite');
  return Math.max(0, n - discount);
}
/** Regra única do desconto, para a loja e para o celular do dono. */
export function checkDiscount(o: Pick<ServiceOrder, 'items' | 'discount' | 'paid' | 'status' | 'coverage'>, discount: number): void {
  const gross = orderTotal(o.items);
  check(isInt(discount), 'Desconto inválido');
  check(o.coverage !== 'garantia', 'Atendimento em garantia já não é cobrado');
  check(discount < gross || (!discount && !gross), 'O desconto precisa ser menor que o valor da OS');
  check(o.status === 'orcamento' || discount >= o.discount, 'A OS já foi autorizada com este desconto. Agora ele só pode aumentar');
  check(gross - discount >= o.paid, 'O cliente já pagou mais do que o valor com esse desconto. Devolva a diferença antes');
}

export interface OrderRules { payment: 'livre' | 'entrada' | 'total'; percent: number; /** O técnico pode receber no cliente. */ street: boolean }
export const DEFAULT_RULES: OrderRules = { payment: 'livre', percent: 50, street: false };
export const PAYMENT_RULE_LABEL: Record<OrderRules['payment'], string> = {
  livre: 'Autorizar sem pagamento', entrada: 'Exigir entrada', total: 'Exigir pagamento total',
};
export function validateRules(v: unknown): OrderRules {
  const d = (v ?? {}) as Record<string, unknown>;
  check(typeof d.payment === 'string' && Object.hasOwn(PAYMENT_RULE_LABEL, d.payment), 'Escolha a regra de pagamento');
  check(isInt(d.percent, 1, 100), 'Entrada deve ficar entre 1% e 100%');
  return { payment: d.payment as OrderRules['payment'], percent: d.percent, street: d.street === true };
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

/** Sobra de peça: o que saiu menos o que o técnico disse que usou. */
export const leftoverOf = (s: PartState, f: FieldReport | null) => (f && f.used[s.sku] !== undefined ? Math.max(0, s.out - f.used[s.sku]) : 0);
export const pendingReceipts = (o: Pick<ServiceOrder, 'receipts'>) => o.receipts.filter((r) => r.accepted === null);

export interface FieldInfo { linked: boolean; technicians: string[]; types: { key: string; label: string; minutes: number }[] }
/** Mesmo técnico em dois lugares ao mesmo tempo. */
export function conflictsOf(list: readonly ServiceOrder[], o: Pick<ServiceOrder, 'id' | 'technician' | 'scheduledAt' | 'fieldType' | 'kind'>, types: FieldInfo['types'] = []): ServiceOrder[] {
  const who = o.technician.trim().toLowerCase(), end = (x: { scheduledAt: number | null; fieldType: string }) => x.scheduledAt! + (types.find((t) => t.key === x.fieldType)?.minutes ?? 60) * 60_000;
  if (!who || !o.scheduledAt || o.kind !== 'campo') return [];
  return list.filter((x) => x.id !== o.id && x.kind === 'campo' && x.scheduledAt && ['orcamento', 'autorizada', 'execucao'].includes(x.status) && x.technician.trim().toLowerCase() === who && x.scheduledAt < end(o) && end(x) > o.scheduledAt!);
}

const SERIAL = /^[A-Za-z0-9 ./_-]{2,60}$/;
export function validateSerials(v: unknown): string[] {
  check(Array.isArray(v) && v.length <= 200, 'Números de série inválidos');
  const out = [...new Set((v as unknown[]).map((s) => text(s).toUpperCase()).filter(Boolean))];
  for (const s of out) check(SERIAL.test(s), `Número de série inválido: ${s.slice(0, 60)}`);
  return out;
}

export type ContractStatus = 'ativo' | 'pausado' | 'encerrado';
export interface Contract { id: string; number: number; customer: string; phone: string; address: string; description: string; technician: string; fieldType: string; amount: number; dueDay: number; nextCharge: string; visitMonths: number; nextVisit: string | null; status: ContractStatus }
export type ContractInput = Omit<Contract, 'number' | 'status' | 'nextCharge'> & { firstMonth: string };
export function validateContract(v: unknown): ContractInput {
  const d = (v ?? {}) as Record<string, unknown>;
  const c = { id: d.id as string, customer: text(d.customer), phone: text(d.phone), address: text(d.address), description: text(d.description), technician: text(d.technician), fieldType: text(d.fieldType), amount: d.amount as number, dueDay: d.dueDay as number, visitMonths: d.visitMonths as number, nextVisit: text(d.nextVisit) || null, firstMonth: text(d.firstMonth) };
  check(isText(c.id, 64), 'Contrato inválido');
  check(isText(c.customer, 120), 'Informe o cliente');
  check(c.phone.length <= 30 && c.address.length <= 200 && c.technician.length <= 80 && c.fieldType.length <= 40, 'Algum campo passou do tamanho permitido');
  check(isText(c.description, 1000), 'Descreva o que o contrato cobre');
  check(isInt(c.amount, 0, MAX_CENTS), 'Valor mensal inválido');
  check(isInt(c.dueDay, 1, 28), 'O vencimento deve ficar entre o dia 1 e o 28');
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(c.firstMonth), 'Informe o primeiro mês de cobrança');
  check(isInt(c.visitMonths, 0, 24), 'Intervalo de visitas inválido');
  check(!c.visitMonths || (c.nextVisit && isDate(c.nextVisit)), 'Informe a data da primeira visita');
  return { ...c, nextVisit: c.visitMonths ? c.nextVisit : null };
}
