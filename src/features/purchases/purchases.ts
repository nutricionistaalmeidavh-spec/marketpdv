/**
 * Compras e fornecedores: pedido (rascunho → enviado), recebimento parcial com lote/validade,
 * devolução ao fornecedor e conta a pagar gerada pelo que foi recebido.
 * Portado de POSPDV server/purchases.js (sem ingredientes/fichas de restaurante).
 */
import { addMonths, allocateCents, check, isDate, isInt, isText } from '../shared/rules.ts';
import { cnpjValid, cpfValid } from '../payments/pix.ts';
import { issue, receive, type StockBook } from '../stock/ledger.ts';

export interface Supplier { id: string; name: string; document: string; phone: string; email: string; active: boolean }

export interface PurchaseLine {
  sku: string;
  name: string;
  /** Quantidade pedida (milésimos). */
  qty: number;
  /** Custo unitário em centavos (por un ou kg). */
  cost: number;
  received: number;
  returned: number;
}

export type PurchaseStatus = 'rascunho' | 'enviado' | 'parcial' | 'recebido' | 'cancelado';

export interface Receipt {
  id: string;
  at: number;
  lines: { sku: string; qty: number; lot?: { lot: string; expires: string; manufactured?: string | null } | null }[];
  amount: number;
}

export interface Payable {
  id: string;
  purchaseId: string;
  supplierId: string;
  description: string;
  amount: number;
  due: string;
  paid: number;
  /** Negativo quando é crédito por devolução. */
  kind: 'compra' | 'credito_devolucao';
}

export interface Purchase {
  id: string;
  supplierId: string;
  reference: string;
  status: PurchaseStatus;
  lines: PurchaseLine[];
  /** Parcelas da conta a pagar (1 = à vista no vencimento). */
  installments: number;
  firstDue: string;
  receipts: Receipt[];
  createdAt: number;
  cancelReason?: string;
}

export interface PurchaseBook {
  suppliers: Supplier[];
  purchases: Purchase[];
  payables: Payable[];
}

export const emptyPurchases = (): PurchaseBook => ({ suppliers: [], purchases: [], payables: [] });

export function saveSupplier(book: PurchaseBook, s: Supplier): PurchaseBook {
  check(isText(s.id, 64) && isText(s.name, 120), 'Fornecedor inválido');
  const doc = (s.document ?? '').replace(/\D/g, '');
  check(!doc || (doc.length === 11 ? cpfValid(doc) : cnpjValid(doc)), 'CPF/CNPJ do fornecedor inválido');
  check(!book.suppliers.some((x) => x.id !== s.id && doc && x.document === doc), 'Fornecedor já cadastrado com este documento');
  const v: Supplier = { id: s.id, name: s.name.trim(), document: doc, phone: (s.phone ?? '').trim(), email: (s.email ?? '').trim(), active: s.active !== false };
  return {
    ...book,
    suppliers: book.suppliers.some((x) => x.id === v.id) ? book.suppliers.map((x) => (x.id === v.id ? v : x)) : [...book.suppliers, v],
  };
}

export const purchaseTotal = (p: Purchase) => p.lines.reduce((n, l) => n + Math.round((l.qty * l.cost) / 1000), 0);

export function savePurchase(
  book: PurchaseBook,
  p: { id: string; supplierId: string; reference?: string; lines: { sku: string; name: string; qty: number; cost: number }[]; installments?: number; firstDue: string },
  now: number,
): PurchaseBook {
  const old = book.purchases.find((x) => x.id === p.id);
  check(!old || old.status === 'rascunho', 'Só é possível editar pedidos em rascunho');
  check(book.suppliers.some((s) => s.id === p.supplierId && s.active), 'Fornecedor inválido ou inativo');
  check(Array.isArray(p.lines) && p.lines.length > 0 && p.lines.length <= 200, 'Informe os itens do pedido');
  check(new Set(p.lines.map((l) => l.sku)).size === p.lines.length, 'Item repetido no pedido');
  for (const l of p.lines) check(isInt(l.qty, 1) && isInt(l.cost) && isText(l.name, 120), `Item ${l.name || l.sku} inválido`);
  const installments = p.installments ?? 1;
  check(isInt(installments, 1, 12) && isDate(p.firstDue), 'Vencimento ou parcelas inválidos');
  const v: Purchase = {
    id: p.id,
    supplierId: p.supplierId,
    reference: (p.reference ?? '').trim().slice(0, 120),
    status: 'rascunho',
    lines: p.lines.map((l) => ({ sku: l.sku, name: l.name.trim(), qty: l.qty, cost: l.cost, received: 0, returned: 0 })),
    installments,
    firstDue: p.firstDue,
    receipts: [],
    createdAt: old?.createdAt ?? now,
  };
  check(purchaseTotal(v) > 0, 'Total do pedido inválido');
  return { ...book, purchases: old ? book.purchases.map((x) => (x.id === v.id ? v : x)) : [...book.purchases, v] };
}

function update(book: PurchaseBook, p: Purchase): PurchaseBook {
  return { ...book, purchases: book.purchases.map((x) => (x.id === p.id ? p : x)) };
}

function find(book: PurchaseBook, id: string): Purchase {
  const p = book.purchases.find((x) => x.id === id);
  check(p, 'Pedido não encontrado');
  return p;
}

export function sendPurchase(book: PurchaseBook, id: string): PurchaseBook {
  const p = find(book, id);
  check(p.status === 'rascunho', 'Pedido já enviado');
  return update(book, { ...p, status: 'enviado' });
}

export function cancelPurchase(book: PurchaseBook, id: string, reason: string): PurchaseBook {
  const p = find(book, id);
  check(['rascunho', 'enviado'].includes(p.status), 'Pedido com recebimento não pode ser cancelado; use devolução');
  check(isText(reason, 500), 'Informe o motivo');
  return update(book, { ...p, status: 'cancelado', cancelReason: reason.trim() });
}

/**
 * Recebimento (total ou parcial). Gera entradas de estoque com custo do pedido e lote,
 * e contas a pagar proporcionais ao valor recebido. Idempotente pelo id do recebimento.
 */
export function receivePurchase(
  book: PurchaseBook,
  stock: StockBook,
  r: Receipt,
  purchaseId: string,
  now: number,
): { book: PurchaseBook; stock: StockBook } {
  const p = find(book, purchaseId);
  if (p.receipts.some((x) => x.id === r.id)) return { book, stock };
  check(['enviado', 'parcial', 'rascunho'].includes(p.status), 'Pedido indisponível para recebimento');
  check(Array.isArray(r.lines) && r.lines.length > 0, 'Informe o que chegou');
  let st = stock;
  let amount = 0;
  const lines = p.lines.map((l) => ({ ...l }));
  r.lines.forEach((rl, i) => {
    const line = lines.find((l) => l.sku === rl.sku);
    check(line, 'Item fora do pedido');
    check(isInt(rl.qty, 1) && line.received + rl.qty <= line.qty, `Quantidade acima do pedido: ${line.name}`);
    line.received += rl.qty;
    amount += Math.round((rl.qty * line.cost) / 1000);
    st = receive(st, { id: `${r.id}:${i}`, sku: rl.sku, qty: rl.qty, unitCost: line.cost, reason: `Compra ${p.reference || p.id}`, ref: p.id, lot: rl.lot ?? null }, now);
  });
  const complete = lines.every((l) => l.received >= l.qty);
  const parts = allocateCents(Array<number>(p.installments).fill(1), amount);
  const payables: Payable[] = parts.map((value, i) => ({
    id: `${r.id}:pg${i + 1}`,
    purchaseId: p.id,
    supplierId: p.supplierId,
    description: `Compra ${p.reference || p.id}` + (p.installments > 1 ? ` (${i + 1}/${p.installments})` : ''),
    amount: value,
    due: addMonths(p.firstDue, i),
    paid: 0,
    kind: 'compra',
  }));
  const next: Purchase = { ...p, lines, status: complete ? 'recebido' : 'parcial', receipts: [...p.receipts, { ...r, at: now, amount }] };
  return { book: { ...update(book, next), payables: [...book.payables, ...payables.filter((x) => x.amount > 0)] }, stock: st };
}

/** Devolução ao fornecedor do que já foi recebido: baixa estoque e gera crédito (abate contas). */
export function returnToSupplier(
  book: PurchaseBook,
  stock: StockBook,
  p: { id: string; purchaseId: string; lines: { sku: string; qty: number; lotId?: string }[]; reason: string },
  today: string,
  now: number,
): { book: PurchaseBook; stock: StockBook } {
  if (book.payables.some((x) => x.id === p.id)) return { book, stock };
  const purchase = find(book, p.purchaseId);
  check(isText(p.reason, 500), 'Informe o motivo da devolução');
  let st = stock;
  let amount = 0;
  const lines = purchase.lines.map((l) => ({ ...l }));
  p.lines.forEach((rl, i) => {
    const line = lines.find((l) => l.sku === rl.sku);
    check(line && isInt(rl.qty, 1) && line.returned + rl.qty <= line.received, 'Devolução acima do recebido');
    line.returned += rl.qty;
    amount += Math.round((rl.qty * line.cost) / 1000);
    st = issue(st, { id: `${p.id}:${i}`, sku: rl.sku, qty: rl.qty, kind: 'devolucao_fornecedor', reason: p.reason, ref: purchase.id, lotId: rl.lotId }, today, now).book;
  });
  const credit: Payable = {
    id: p.id,
    purchaseId: purchase.id,
    supplierId: purchase.supplierId,
    description: `Devolução ${purchase.reference || purchase.id}`,
    amount: -amount,
    due: today,
    paid: 0,
    kind: 'credito_devolucao',
  };
  return { book: { ...update(book, { ...purchase, lines }), payables: [...book.payables, credit] }, stock: st };
}

/** Saldo devido ao fornecedor (compras − créditos − pagamentos). */
export function supplierBalance(book: PurchaseBook, supplierId: string): number {
  return book.payables.filter((x) => x.supplierId === supplierId).reduce((n, x) => n + x.amount - x.paid, 0);
}
