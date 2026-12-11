/**
 * Regras puras de consulta, inventário e conferência de recebimento pelo celular.
 * Quantidades sempre em milésimos (1 un = 1000; 1,250 kg = 1250).
 */

export interface LookupProduct {
  id: string;
  name: string;
  eans: string[];
  internalCode?: string;
  price: number;
  unit: 'un' | 'kg' | 'L';
  active?: boolean;
}

export interface StockInfo {
  qtyMilli: number;
  minMilli?: number;
}

export interface LookupResult {
  id: string;
  name: string;
  price: number;
  unit: LookupProduct['unit'];
  stockMilli: number | null;
  minMilli: number | null;
  low: boolean;
}

export function normalizeCode(code: unknown): string {
  const v = typeof code === 'string' ? code.replace(/\s+/g, '') : '';
  if (!/^[A-Za-z0-9-]{1,32}$/.test(v)) throw new Error('Código inválido');
  return v;
}

/** Consulta de preço e estoque por EAN ou código interno. */
export function lookup(
  code: unknown,
  products: LookupProduct[],
  stock: (productId: string) => StockInfo | null,
): LookupResult | null {
  const c = normalizeCode(code);
  const p = products.find((x) => x.active !== false && (x.eans.includes(c) || x.internalCode === c || x.id === c));
  if (!p) return null;
  const s = stock(p.id);
  return {
    id: p.id,
    name: p.name,
    price: p.price,
    unit: p.unit,
    stockMilli: s?.qtyMilli ?? null,
    minMilli: s?.minMilli ?? null,
    low: !!s && s.minMilli != null && s.qtyMilli <= s.minMilli,
  };
}

export interface CountEntry {
  id: string; // commandId
  productId: string;
  qtyMilli: number;
  mode: 'somar' | 'definir';
  countedAt: number;
}

export function validateCount(e: CountEntry): CountEntry {
  if (typeof e.id !== 'string' || e.id.length < 8 || e.id.length > 64) throw new Error('commandId inválido');
  if (typeof e.productId !== 'string' || !e.productId) throw new Error('Produto inválido');
  if (!Number.isSafeInteger(e.qtyMilli) || e.qtyMilli < 0 || e.qtyMilli > 1_000_000_000)
    throw new Error('Quantidade inválida');
  if (e.mode !== 'somar' && e.mode !== 'definir') throw new Error('Modo de contagem inválido');
  return e;
}

/**
 * Consolida as contagens: "somar" acumula bipagens (cada leitura do código soma 1 un),
 * "definir" substitui o total (digitou 12 depois de contar a prateleira).
 * Reenvio do mesmo commandId é ignorado.
 */
export function consolidate(entries: CountEntry[]): Map<string, number> {
  const seen = new Set<string>();
  const total = new Map<string, number>();
  for (const e of [...entries].sort((a, b) => a.countedAt - b.countedAt)) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const prev = total.get(e.productId) ?? 0;
    total.set(e.productId, e.mode === 'definir' ? e.qtyMilli : prev + e.qtyMilli);
  }
  return total;
}

export interface InventoryDiff {
  productId: string;
  expectedMilli: number;
  countedMilli: number;
  diffMilli: number;
}

export interface StockAdjustment {
  type: 'ajuste';
  productId: string;
  qtyMilli: number; // positivo = entra, negativo = sai
  reason: 'inventario';
  reference: string;
}

/**
 * Fecha o inventário: diferença por produto e os movimentos de ajuste para o ledger.
 * Produtos do escopo que ninguém contou NÃO viram zero automaticamente: aparecem em
 * `naoContados` para o gerente decidir (zerar sem querer é o erro mais caro de inventário).
 */
export function closeInventory(
  sessionId: string,
  expected: Map<string, number>,
  entries: CountEntry[],
  { zerarNaoContados = false }: { zerarNaoContados?: boolean } = {},
): { diffs: InventoryDiff[]; adjustments: StockAdjustment[]; naoContados: string[] } {
  const counted = consolidate(entries);
  const naoContados = [...expected.keys()].filter((id) => !counted.has(id));
  if (zerarNaoContados) for (const id of naoContados) counted.set(id, 0);
  const diffs: InventoryDiff[] = [];
  for (const [productId, countedMilli] of counted) {
    const expectedMilli = expected.get(productId) ?? 0;
    diffs.push({ productId, expectedMilli, countedMilli, diffMilli: countedMilli - expectedMilli });
  }
  diffs.sort((a, b) => Math.abs(b.diffMilli) - Math.abs(a.diffMilli) || a.productId.localeCompare(b.productId));
  const adjustments = diffs
    .filter((d) => d.diffMilli !== 0)
    .map((d) => ({ type: 'ajuste' as const, productId: d.productId, qtyMilli: d.diffMilli, reason: 'inventario' as const, reference: sessionId }));
  return { diffs, adjustments, naoContados: zerarNaoContados ? [] : naoContados };
}

export type ReceivingStatus = 'ok' | 'faltando' | 'sobrando' | 'nao_pedido' | 'nao_conferido';

export interface ReceivingLine {
  productId: string;
  orderedMilli: number;
  receivedMilli: number;
  status: ReceivingStatus;
}

/** Conferência de recebimento: compara o pedido de compra com o que foi bipado na doca. */
export function checkReceiving(ordered: Map<string, number>, entries: CountEntry[]): { lines: ReceivingLine[]; ok: boolean } {
  const received = consolidate(entries);
  const ids = new Set([...ordered.keys(), ...received.keys()]);
  const lines: ReceivingLine[] = [...ids].map((productId) => {
    const o = ordered.get(productId) ?? 0;
    const r = received.get(productId);
    const status: ReceivingStatus =
      o === 0 ? 'nao_pedido' : r == null ? 'nao_conferido' : r === o ? 'ok' : r < o ? 'faltando' : 'sobrando';
    return { productId, orderedMilli: o, receivedMilli: r ?? 0, status };
  });
  const order: ReceivingStatus[] = ['nao_pedido', 'sobrando', 'faltando', 'nao_conferido', 'ok'];
  lines.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.productId.localeCompare(b.productId));
  return { lines, ok: lines.every((l) => l.status === 'ok') };
}
