/** Separação de peças: o que o estoquista vê e como cada OS é classificada. */
import type { OrderKind, OrderMove, OrderStatus, PartState } from './ordens.ts';

export interface PickingOrder { id: string; number: number; kind: OrderKind; status: OrderStatus; customer: string; technician: string; description: string; scheduledAt: number | null; unpaid: boolean; parts: PartState[]; moves: OrderMove[] }
export interface PickingProduct { sku: string; code: string; eans: string[]; name: string; unit: 'un' | 'kg'; shelf: number; reserved: number }
export interface PickingData { orders: PickingOrder[]; products: PickingProduct[] }

export type PickingTab = 'separar' | 'separadas' | 'tecnico' | 'devolucoes' | 'falta';
export const PICKING_LABEL: Record<PickingTab, string> = { separar: 'Para separar', separadas: 'Separadas', tecnico: 'Com o técnico', devolucoes: 'Devoluções', falta: 'Em falta' };

const waiting = (o: PickingOrder) => o.status !== 'cancelada' && o.parts.some((p) => p.left > 0);
const ready = (o: PickingOrder) => o.parts.every((p) => p.separated >= p.left);
export const inTab: Record<Exclude<PickingTab, 'falta'>, (o: PickingOrder) => boolean> = {
  separar: (o) => waiting(o) && !ready(o),
  separadas: (o) => waiting(o) && ready(o),
  tecnico: (o) => o.status !== 'cancelada' && o.parts.some((p) => p.out > 0),
  devolucoes: (o) => o.status === 'cancelada' && o.parts.some((p) => p.out > 0),
};
/** Produtos em que a prateleira não cobre o que está reservado. */
export const missingProducts = (d: PickingData) => d.products.filter((p) => p.reserved > Math.max(0, p.shelf)).map((p) => ({ ...p, missing: p.reserved - Math.max(0, p.shelf) }));

/** Código bipado → peça da OS que ainda falta separar. */
export function scanPart(o: PickingOrder, products: readonly PickingProduct[], code: string): PickingProduct | null {
  const c = code.trim().toLowerCase();
  const p = products.find((x) => x.code.toLowerCase() === c || x.eans.includes(c));
  return p && o.parts.some((s) => s.sku === p.sku && s.left > 0) ? p : null;
}
