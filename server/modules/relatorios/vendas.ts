// Fonte de vendas para relatórios e DRE. Lê as tabelas de venda do P0 (migration 0002) e devolve
// SaleRecord (src/features/relatorios/tipos.ts). Enquanto as tabelas não existirem, devolve lista vazia.
import type { Db } from '../../db.ts';
import type { SaleRecord } from '../../../src/features/relatorios/tipos.ts';

export function hasTable(db: Db, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

/** Vendas cujo instante cai em [fromMs, toMs). */
export function loadSales(db: Db, fromMs: number, toMs: number): SaleRecord[] {
  if (!hasTable(db, 'sales')) return [];
  return mapSales(db, fromMs, toMs);
}

// Preenchido quando o esquema de vendas do P0 estiver no main.
function mapSales(_db: Db, _fromMs: number, _toMs: number): SaleRecord[] {
  return [];
}
