/**
 * Estoque por movimentos imutáveis (quantidades em milésimos), custo médio ponderado,
 * lotes com validade e baixa FEFO. A baixa da venda é um passo separado da venda:
 * falta de estoque gera alerta, não bloqueia o caixa.
 * Portado de POSPDV server/stock-logistics.js, server/peripherals/batches.js e src/lotes.js.
 */
import { check, daysBetween, isDate, isInt, isText, MAX_CENTS } from '../shared/rules.ts';
import type { CatalogProduct } from '../catalog/products.ts';

export type StockKind =
  | 'entrada' // compra/recebimento
  | 'venda'
  | 'saida' // consumo interno
  | 'ajuste' // inventário (+/-)
  | 'perda' // quebra, vencimento, furto
  | 'devolucao_cliente'
  | 'devolucao_fornecedor';

export interface Lot {
  id: string;
  sku: string;
  lot: string;
  manufactured: string | null;
  expires: string;
  cost: number;
  receivedAt: number;
}

export interface StockMove {
  id: string;
  sku: string;
  kind: StockKind;
  /** Positivo entra, negativo sai (milésimos). */
  qty: number;
  /** Custo unitário (por un ou kg) na data do movimento. */
  unitCost: number;
  lotId: string | null;
  reason: string;
  ref: string | null;
  at: number;
}

export interface StockBook {
  lots: Lot[];
  moves: StockMove[];
  /** Custo médio corrente por SKU (centavos por unidade/kg). */
  avgCost: Record<string, number>;
}

export const emptyStock = (): StockBook => ({ lots: [], moves: [], avgCost: {} });

const MAX_QTY = 100_000_000; // 100 mil un/kg

export function balance(book: StockBook, sku: string, lotId?: string | null): number {
  let n = 0;
  for (const m of book.moves) if (m.sku === sku && (lotId === undefined || m.lotId === lotId)) n += m.qty;
  return n;
}

export function lotBalances(book: StockBook, sku: string) {
  return book.lots
    .filter((l) => l.sku === sku)
    .map((l) => ({ ...l, qty: balance(book, sku, l.id) }))
    .sort((a, b) => a.expires.localeCompare(b.expires) || a.receivedAt - b.receivedAt);
}

function push(book: StockBook, moves: StockMove[], avgCost = book.avgCost): StockBook {
  return { ...book, moves: [...book.moves, ...moves], avgCost };
}

export interface ReceiveInput {
  id: string;
  sku: string;
  qty: number;
  unitCost: number;
  reason?: string;
  ref?: string | null;
  lot?: { lot: string; expires: string; manufactured?: string | null } | null;
}

/** Entrada com custo médio ponderado; com lote, cria (ou reaproveita) o lote. */
export function receive(book: StockBook, p: ReceiveInput, now: number): StockBook {
  if (book.moves.some((m) => m.id === p.id)) return book;
  check(isInt(p.qty, 1, MAX_QTY) && isInt(p.unitCost, 0, MAX_CENTS), 'Quantidade ou custo inválido');
  let lots = book.lots;
  let lotId: string | null = null;
  if (p.lot) {
    check(isText(p.lot.lot, 80) && isDate(p.lot.expires), 'Lote e validade obrigatórios');
    check(p.lot.manufactured == null || (isDate(p.lot.manufactured) && p.lot.manufactured <= p.lot.expires), 'Fabricação inválida');
    const same = lots.find((l) => l.sku === p.sku && l.lot === p.lot!.lot.trim() && l.expires === p.lot!.expires);
    if (same) lotId = same.id;
    else {
      lotId = `${p.id}:lote`;
      lots = [...lots, { id: lotId, sku: p.sku, lot: p.lot.lot.trim(), manufactured: p.lot.manufactured ?? null, expires: p.lot.expires, cost: p.unitCost, receivedAt: now }];
    }
  }
  const current = Math.max(0, balance(book, p.sku));
  const oldAvg = book.avgCost[p.sku] ?? p.unitCost;
  const avg = Math.round((current * oldAvg + p.qty * p.unitCost) / (current + p.qty));
  return push(
    { ...book, lots },
    [{ id: p.id, sku: p.sku, kind: 'entrada', qty: p.qty, unitCost: p.unitCost, lotId, reason: p.reason ?? 'Entrada', ref: p.ref ?? null, at: now }],
    { ...book.avgCost, [p.sku]: avg },
  );
}

export interface Allocation { lotId: string | null; lot: string; qty: number; expires: string | null }

/**
 * Planeja a saída por FEFO (vence primeiro, sai primeiro), ignorando lotes vencidos.
 * O que faltar sai como "sem lote" (pode deixar o saldo negativo, gerando alerta).
 */
export function planFefo(book: StockBook, sku: string, qty: number, today: string): { allocations: Allocation[]; shortage: number } {
  check(isInt(qty, 1, MAX_QTY), 'Quantidade inválida');
  let left = qty;
  const allocations: Allocation[] = [];
  for (const l of lotBalances(book, sku)) {
    if (!left) break;
    if (l.qty <= 0 || l.expires < today) continue;
    const take = Math.min(left, l.qty);
    allocations.push({ lotId: l.id, lot: l.lot, qty: take, expires: l.expires });
    left -= take;
  }
  if (left) {
    const free = Math.max(0, balance(book, sku, null));
    const shortage = Math.max(0, left - free);
    allocations.push({ lotId: null, lot: 'Sem lote', qty: left, expires: null });
    return { allocations, shortage };
  }
  return { allocations, shortage: 0 };
}

export interface IssueInput {
  id: string;
  sku: string;
  qty: number;
  kind: 'venda' | 'saida' | 'perda' | 'devolucao_fornecedor';
  reason: string;
  ref?: string | null;
  /** Saída de um lote específico (ex.: descarte de lote vencido). */
  lotId?: string;
}

export function issue(book: StockBook, p: IssueInput, today: string, now: number): { book: StockBook; shortage: number } {
  if (book.moves.some((m) => m.id === p.id || m.id.startsWith(p.id + ':'))) return { book, shortage: 0 };
  check(isText(p.reason, 500), 'Informe o motivo');
  const cost = book.avgCost[p.sku] ?? 0;
  if (p.lotId) {
    const available = balance(book, p.sku, p.lotId);
    check(isInt(p.qty, 1, MAX_QTY) && available >= p.qty, 'Saldo do lote insuficiente');
    return {
      book: push(book, [{ id: p.id, sku: p.sku, kind: p.kind, qty: -p.qty, unitCost: cost, lotId: p.lotId, reason: p.reason.trim(), ref: p.ref ?? null, at: now }]),
      shortage: 0,
    };
  }
  const plan = planFefo(book, p.sku, p.qty, today);
  const moves = plan.allocations.map((a, i) => ({
    id: `${p.id}:${i}`,
    sku: p.sku,
    kind: p.kind,
    qty: -a.qty,
    unitCost: cost,
    lotId: a.lotId,
    reason: p.reason.trim(),
    ref: p.ref ?? null,
    at: now,
  }));
  return { book: push(book, moves), shortage: plan.shortage };
}

/** Baixa de uma venda concluída (executada depois de gravar a venda). */
export function issueSale(
  book: StockBook,
  saleId: string,
  lines: readonly { sku: string; qty: number }[],
  today: string,
  now: number,
): { book: StockBook; shortages: { sku: string; qty: number }[] } {
  const shortages: { sku: string; qty: number }[] = [];
  let b = book;
  lines.forEach((l, i) => {
    const r = issue(b, { id: `venda:${saleId}:${i}`, sku: l.sku, qty: l.qty, kind: 'venda', reason: 'Venda', ref: saleId }, today, now);
    b = r.book;
    if (r.shortage) shortages.push({ sku: l.sku, qty: r.shortage });
  });
  return { book: b, shortages };
}

/** Ajuste de inventário: informa o saldo contado e o sistema lança a diferença. */
export function adjustTo(book: StockBook, p: { id: string; sku: string; counted: number; reason: string; lotId?: string | null }, now: number): StockBook {
  if (book.moves.some((m) => m.id === p.id)) return book;
  check(isInt(p.counted, 0, MAX_QTY) && isText(p.reason, 500), 'Contagem ou motivo inválido');
  const lotId = p.lotId ?? null;
  const diff = p.counted - (lotId ? balance(book, p.sku, lotId) : balance(book, p.sku));
  if (!diff) return book;
  return push(book, [{ id: p.id, sku: p.sku, kind: 'ajuste', qty: diff, unitCost: book.avgCost[p.sku] ?? 0, lotId, reason: p.reason.trim(), ref: null, at: now }]);
}

/** Devolução de cliente com retorno ao estoque (mercadoria revendável). */
export function returnFromCustomer(book: StockBook, p: { id: string; sku: string; qty: number; ref: string }, now: number): StockBook {
  if (book.moves.some((m) => m.id === p.id)) return book;
  check(isInt(p.qty, 1, MAX_QTY), 'Quantidade inválida');
  return push(book, [{ id: p.id, sku: p.sku, kind: 'devolucao_cliente', qty: p.qty, unitCost: book.avgCost[p.sku] ?? 0, lotId: null, reason: 'Devolução de cliente', ref: p.ref, at: now }]);
}

export type LotStatus = 'vencido' | 'vence_logo' | 'valido' | 'esgotado';

export function lotStatus(expires: string, qty: number, today: string, warnDays = 7): LotStatus {
  if (qty <= 0) return 'esgotado';
  if (expires < today) return 'vencido';
  return daysBetween(today, expires) <= warnDays ? 'vence_logo' : 'valido';
}

export interface StockAlert {
  kind: 'vencido' | 'vence_logo' | 'abaixo_minimo' | 'negativo';
  sku: string;
  name: string;
  qty: number;
  detail: string;
}

export function stockBalances(book:StockBook):Map<string,number>{const bySku=new Map<string,number>();for(const m of book.moves)bySku.set(m.sku,(bySku.get(m.sku)??0)+m.qty);return bySku;}

export function stockAlerts(book: StockBook, catalog: readonly CatalogProduct[], today: string, warnDays = 7): StockAlert[] {
  const out: StockAlert[] = [];
  const quantities=stockBalances(book),byLot=new Map<string,number>(),lots=new Map<string,Lot[]>();
  for(const m of book.moves)if(m.lotId)byLot.set(m.lotId,(byLot.get(m.lotId)??0)+m.qty);
  for(const l of book.lots){const list=lots.get(l.sku)??[];list.push(l);lots.set(l.sku,list);}
  for (const p of catalog) {
    if (!p.active) continue;
    const qty = quantities.get(p.id)??0;
    if (qty < 0) out.push({ kind: 'negativo', sku: p.id, name: p.name, qty, detail: 'Saldo negativo: confira entradas e inventário' });
    else if (p.minStock > 0 && qty < p.minStock)
      out.push({ kind: 'abaixo_minimo', sku: p.id, name: p.name, qty, detail: `Mínimo ${p.minStock / 1000}` });
    for (const l of (lots.get(p.id)??[]).map(l=>({...l,qty:byLot.get(l.id)??0})).sort((a,b)=>a.expires.localeCompare(b.expires)||a.receivedAt-b.receivedAt)) {
      const st = lotStatus(l.expires, l.qty, today, warnDays);
      if (st === 'vencido' || st === 'vence_logo')
        out.push({ kind: st, sku: p.id, name: p.name, qty: l.qty, detail: `Lote ${l.lot}, validade ${l.expires.split('-').reverse().join('/')}` });
    }
  }
  const order = { vencido: 0, negativo: 1, vence_logo: 2, abaixo_minimo: 3 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
}

/** Valor do estoque a custo médio. */
export function stockValue(book: StockBook, skus: readonly string[]): number {
  const bySku=stockBalances(book);return skus.reduce((n, s) => n + Math.round((Math.max(0, bySku.get(s)??0) * (book.avgCost[s] ?? 0)) / 1000), 0);
}
