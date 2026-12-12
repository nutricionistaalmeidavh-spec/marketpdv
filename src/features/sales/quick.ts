/**
 * Caixa rápido: favoritos por operador, desfazer último item e cadastro rápido autorizado.
 * Portado de POSPDV src/cashier-quick.js.
 */
import { check } from '../shared/rules.ts';

export const MAX_FAVORITES = 12;

export function readFavorites(storage: Pick<Storage, 'getItem'>, operatorId: string): string[] {
  try {
    const v = JSON.parse(storage.getItem(`marketpdv:favoritos:${operatorId}`) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, MAX_FAVORITES) : [];
  } catch {
    return [];
  }
}

export function toggleFavorite(list: readonly string[], sku: string): string[] {
  if (list.includes(sku)) return list.filter((x) => x !== sku);
  check(list.length < MAX_FAVORITES, `Limite de ${MAX_FAVORITES} favoritos`);
  return [...list, sku];
}

/** Histórico de adições da venda para "desfazer último item". */
export interface AddEvent { sku: string; qty: number }

export function undoLast<T extends { productId: string; qty: number }>(lines: readonly T[], history: readonly AddEvent[]): { lines: T[]; history: AddEvent[] } {
  const last = history.at(-1);
  if (!last) return { lines: [...lines], history: [] };
  const next = lines
    .map((l) => (l.productId === last.sku ? { ...l, qty: l.qty - last.qty } : l))
    .filter((l) => l.qty > 0);
  return { lines: next, history: history.slice(0, -1) };
}

/** Cadastro rápido no caixa só com permissão de catálogo ou aprovação do supervisor. */
export function canQuickRegister(permissions: readonly string[], supervisorApproved: boolean): boolean {
  return permissions.includes('catalog') || supervisorApproved;
}
