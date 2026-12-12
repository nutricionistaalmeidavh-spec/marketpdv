// Fonte de vendas para relatórios e DRE: lê as tabelas imutáveis do P0 (0002_vendas) e devolve
// SaleRecord (src/features/relatorios/tipos.ts). Venda cancelada = linha em sale_cancellations.
// Categoria e custo vêm do cadastro de produtos quando ele existir (P1, tabela `products` com
// colunas category/cost); até lá, categoria do catálogo de demonstração e custo desconhecido.
import {proportion} from '../../../src/features/shared/rules.ts';
import type { Db } from '../../db.ts';
import { CATALOG_BY_ID, CATEGORIES } from '../../../src/data/catalog.ts';
import type { PayMethod, SaleRecord } from '../../../src/features/relatorios/tipos.ts';

const CATEGORY_LABEL = new Map<string, string>(CATEGORIES.map((c) => [c.id, c.label]));
const METHOD: Record<string, PayMethod> = { dinheiro: 'dinheiro', pix: 'pix', cartao: 'credito', credito: 'credito', debito: 'debito', fiado: 'fiado' };

export function hasTable(db: Db, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

const columns = (db: Db, table: string) => new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));

type Row = Record<string, string | number | null>;

/** Vendas cujo instante cai em [fromMs, toMs). */
export function loadSales(db: Db, fromMs: number, toMs: number): SaleRecord[] {
  if (!hasTable(db, 'sales')) return [];
  const sales = db
    .prepare(
      `SELECT s.*, c.sale_id AS cancelled FROM sales s LEFT JOIN sale_cancellations c ON c.sale_id = s.id
       WHERE s.created_at >= ? AND s.created_at < ? ORDER BY s.created_at, s.number`,
    )
    .all(fromMs, toMs) as Row[];
  if (!sales.length) return [];
  const ids = sales.map((s) => s.id as string);
  const items = new Map<string, Row[]>();
  const pays = new Map<string, Row[]>();
  const refunds=new Map<string,Row[]>();
  const append=(map:Map<string,Row[]>,r:Row)=>{const key=String(r.sale_id);const list=map.get(key)??[];list.push(r);map.set(key,list);};
  // Em lotes para não estourar o limite de parâmetros do SQLite.
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const marks = chunk.map(() => '?').join(',');
    for (const r of db.prepare(`SELECT * FROM sale_items WHERE sale_id IN (${marks}) ORDER BY sale_id, line`).all(...chunk) as Row[])
      append(items,r);
    for (const r of db.prepare(`SELECT * FROM sale_payments WHERE sale_id IN (${marks}) ORDER BY sale_id, line`).all(...chunk) as Row[])
      append(pays,r);
    for(const r of db.prepare(`SELECT * FROM sale_returns WHERE sale_id IN (${marks})`).all(...chunk) as Row[])append(refunds,r);
  }

  const products = new Map<string, { category: string | null; cost: number | null; unit: string | null }>();
  if (hasTable(db, 'products')) {
    const cols = columns(db, 'products');
    const pick = (c: string) => (cols.has(c) ? c : 'NULL');
    for (const r of db.prepare(`SELECT id, ${pick('category')} AS category, ${pick('cost')} AS cost, ${pick('unit')} AS unit FROM products`).all() as Row[])
      products.set(r.id as string, { category: r.category as string | null, cost: r.cost as number | null, unit: r.unit as string | null });
  }

  return sales.map((s) => {
    const rs=refunds.get(s.id as string)??[];
    const returnedLines=rs.flatMap(r=>JSON.parse(String(r.lines)) as {itemId:string,qty:number,amount:number,restock:boolean}[]);
    const refundedPayments:Partial<Record<PayMethod,number>>={};
    for(const r of rs)for(const p of JSON.parse(String(r.payments)) as {method:PayMethod,amount:number}[])refundedPayments[p.method]=(refundedPayments[p.method]??0)+p.amount;
    const change = s.change as number;
    let left = change;
    // Troco sai do dinheiro: o relatório mostra o que ficou com a loja em cada forma.
    const payments = (pays.get(s.id as string) ?? []).map((p) => {
      const method = METHOD[p.method as string] ?? 'outro';
      let amount = p.amount as number;
      if (method === 'dinheiro' && left > 0) {
        const off = Math.min(left, amount);
        amount -= off;
        left -= off;
      }
      return { method, amount,...(typeof p.fee_cents==='number'?{fee:p.fee_cents}:{}),...(typeof p.installments==='number'?{installments:p.installments}:{}),...(typeof p.acquirer==='string'?{acquirer:p.acquirer}:{}),...(typeof p.first_due_days==='number'?{firstDueDays:p.first_due_days}:{}) };
    }).filter((p) => p.amount > 0);
    return {
      id: s.id as string,
      number: s.number as number,
      at: new Date(s.created_at as number).toISOString(),
      operator: s.operator_name as string,
      register: 'Caixa',
      customer: (s.customer_name as string) || 'Consumidor final',
      ...(typeof s.customer_id==='string'?{customerId:s.customer_id}:{}),
      status: s.cancelled ? 'cancelada' : 'concluida',
      discount: s.discount as number,
      total: s.total as number,
      returned:rs.reduce((n,r)=>n+Number(r.amount),0),refundedPayments,
      payments,
      lines: (items.get(s.id as string) ?? []).map((i) => {
        const p = products.get(i.product_id as string);
        const demo = CATALOG_BY_ID.get(i.product_id as string);
        const qtyMilli = i.qty as number;
        const rs=returnedLines.filter(r=>r.itemId===String(i.line));
        const restocked=rs.filter(r=>r.restock).reduce((n,r)=>n+r.qty,0);
        const unit = ((i.unit_snapshot ?? p?.unit) === 'kg' || (i.unit_snapshot ?? p?.unit) === 'l' ? (i.unit_snapshot ?? p?.unit) : demo?.detail === 'kg' ? 'kg' : 'un') as 'un' | 'kg' | 'l';
        return {
          productId: i.product_id as string,
          code: (i.ean as string) || (i.product_id as string),
          name: i.name as string,
          category: (i.category_snapshot as string|null) ?? p?.category ?? CATEGORY_LABEL.get(demo?.category ?? '') ?? 'Sem categoria',
          qtyMilli,
          unit,
          gross: i.total as number,
          cost: typeof i.cost_snapshot==='number'?i.cost_snapshot:null,
          returnedQtyMilli:rs.reduce((n,r)=>n+r.qty,0),returnedNet:rs.reduce((n,r)=>n+r.amount,0),restockedCost:typeof i.cost_snapshot==='number'?proportion(i.cost_snapshot,restocked,qtyMilli):0,
        };
      }),
    } satisfies SaleRecord;
  });
}
