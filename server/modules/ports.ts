// Pontos de encaixe com P1 (produtos, estoque, vendas) e P2 (relatórios). P3/P4 foram feitos em
// paralelo e não leem tabelas de outras etapas diretamente: quem integra registra a implementação
// aqui (normalmente no módulo de comandos de produtos/estoque). Sem registro, a rota responde 503
// com uma mensagem clara em vez de quebrar.
import type { Db } from '../db.ts';
import { AppError } from '../errors.ts';
import type { LookupProduct, StockAdjustment, StockInfo } from './rede/inventario.ts';
import type { ProdutoCompra } from './compras/sugestao.ts';
import type { ResumoLoja } from './ia/assistente.ts';

export interface Ports {
  /** Produtos ativos para consulta por EAN/código. */
  products?: (db: Db) => LookupProduct[];
  /** Saldo e mínimo de um produto (ledger de estoque do P1). */
  stock?: (db: Db, productId: string) => StockInfo | null;
  /** Grava os ajustes do inventário no ledger de estoque, dentro da transação do comando. */
  applyAdjustments?: (db: Db, adjustments: StockAdjustment[], ctx: { userId: string; now: number }) => void;
  /** Itens pedidos num pedido de compra (P1 compras), em milésimos. */
  purchaseOrder?: (db: Db, orderId: string) => Map<string, number> | null;
  /** Histórico de venda por dia, estoque, mínimo, embalagem e prazo (P1/P2). */
  purchaseInputs?: (db: Db, days: number) => ProdutoCompra[];
  /** Resumo agregado para o assistente IA (P2 relatórios). */
  storeSummary?: (db: Db, from: string, to: string) => ResumoLoja;
}

const ports: Ports = {};

export function registerPorts(p: Ports): void {
  Object.assign(ports, p);
}

export function port<K extends keyof Ports>(name: K): NonNullable<Ports[K]> {
  const fn = ports[name];
  if (!fn) throw new AppError(503, 'Recurso ainda não disponível nesta versão (' + name + ')');
  return fn as NonNullable<Ports[K]>;
}

/** Só para testes. */
export function resetPorts(): void {
  for (const k of Object.keys(ports)) delete (ports as Record<string, unknown>)[k];
}
