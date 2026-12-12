import type {Db} from '../../db.ts';
/** Auditoria somente leitura. Compara registros de origem, nunca corrige silenciosamente. */
export function checkFinancialIntegrity(db:Db){
 const count=(sql:string)=>Number(db.prepare(sql).get()?.n??0);
 return {
 saleTotalsMismatch:count(`SELECT COUNT(*) n FROM sales s WHERE s.subtotal<>COALESCE((SELECT SUM(total) FROM sale_items i WHERE i.sale_id=s.id),0) OR s.paid<>COALESCE((SELECT SUM(amount) FROM sale_payments p WHERE p.sale_id=s.id),0)`),
 cashMismatch:count(`WITH expected AS (SELECT p.sale_id id,p.method,SUM(p.amount)-CASE WHEN p.method='dinheiro' THEN s.change ELSE 0 END amount FROM sale_payments p JOIN sales s ON s.id=p.sale_id GROUP BY p.sale_id,p.method),actual AS (SELECT ref id,method,SUM(amount) amount FROM cash_moves WHERE kind='venda' GROUP BY ref,method),keys AS (SELECT id,method FROM expected UNION SELECT id,method FROM actual) SELECT COUNT(*) n FROM keys k LEFT JOIN expected e ON e.id=k.id AND e.method=k.method LEFT JOIN actual a ON a.id=k.id AND a.method=k.method WHERE COALESCE(e.amount,0)<>COALESCE(a.amount,0)`),
 saleStockMismatch:count(`WITH expected AS (SELECT i.sale_id id,i.product_id sku,SUM(i.qty) qty FROM sale_items i JOIN products p ON p.id=i.product_id GROUP BY i.sale_id,i.product_id),actual AS (SELECT ref id,sku,-SUM(qty) qty FROM stock_moves WHERE kind='venda' GROUP BY ref,sku),keys AS (SELECT id,sku FROM expected UNION SELECT id,sku FROM actual) SELECT COUNT(*) n FROM keys k LEFT JOIN expected e ON e.id=k.id AND e.sku=k.sku LEFT JOIN actual a ON a.id=k.id AND a.sku=k.sku WHERE COALESCE(e.qty,0)<>COALESCE(a.qty,0)`),
 stockBalanceMismatch:count(`WITH ledger AS (SELECT sku,COALESCE(lot_id,'') lot_key,SUM(qty) qty FROM stock_moves GROUP BY sku,COALESCE(lot_id,'')),keys AS (SELECT sku,lot_key FROM ledger UNION SELECT sku,lot_key FROM stock_balance) SELECT COUNT(*) n FROM keys k LEFT JOIN ledger l ON l.sku=k.sku AND l.lot_key=k.lot_key LEFT JOIN stock_balance b ON b.sku=k.sku AND b.lot_key=k.lot_key WHERE COALESCE(l.qty,0)<>COALESCE(b.qty,0)`),
 receivableLinkMismatch:count(`SELECT COUNT(*) n FROM receivables r WHERE NOT EXISTS(SELECT 1 FROM fin_accounts f WHERE f.request_id=r.id AND f.kind='receber') OR (SELECT COUNT(*) FROM fin_accounts f WHERE f.request_id=r.id)>1`),
 excessiveSettlements:count(`SELECT COUNT(*) n FROM fin_accounts f WHERE COALESCE((SELECT SUM(amount) FROM fin_settlements t WHERE t.account_id=f.id),0)>f.amount`),
 excessiveReturns:count(`SELECT COUNT(*) n FROM sales s WHERE COALESCE((SELECT SUM(amount) FROM sale_returns r WHERE r.sale_id=s.id),0)>s.total`)
 };
}
