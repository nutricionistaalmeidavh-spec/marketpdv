import {customerHistory} from '../modules/relatorios/customers.ts';
import {can} from '../permissions.ts';
// Leituras P1: turno atual, catálogo, estoque/alertas, compras, promoções e clientes.
import { registerRoute } from '../routes.ts';
import { AppError } from '../errors.ts';
import { localDate } from '../../src/features/shared/rules.ts';
import { balance, lotBalances, stockAlerts,stockBalances } from '../../src/features/stock/ledger.ts';
import { activePromotions } from '../../src/features/promotions/promotions.ts';
import { openBalance } from '../../src/features/customers/customers.ts';
import * as repo from '../modules/p1/repo.ts';

registerRoute({
  method: 'GET',
  path: '/api/cash/current',
  permission: 'cash',
  handler: ({ db, user }) => {
    const shift=repo.loadCashBook(db,user!.id,false).shifts[0];
    if(!shift)return {shift:null};
    const summary=repo.readShiftSummary(db,shift);
    return {shift:{id:shift.id,opening:shift.opening,openedAt:shift.openedAt,blind:shift.blind},summary:shift.blind?{blind:true,sales:summary.sales,supplies:summary.supplies,withdrawals:summary.withdrawals}:{blind:false,...summary}};
  },
});

registerRoute({
  method: 'GET',
  path: '/api/products',
  permission: 'sale',
  handler: ({ db }) => ({ products: repo.loadCatalog(db) }),
});

registerRoute({
  method: 'GET',
  path: '/api/stock',
  permission: 'stock',
  handler: ({ db, url }) => {
    const sku = url.searchParams.get('sku');
    const catalog = repo.loadCatalog(db,sku?[sku]:undefined);
    if (sku) {
      if (!catalog.some((p) => p.id === sku)) throw new AppError(404, 'Produto não encontrado');
      const book = repo.loadStock(db, [sku]);
      return { sku, qty: balance(book, sku), avgCost: book.avgCost[sku] ?? 0, lots: lotBalances(book, sku), moves: book.moves.slice(-100).reverse() };
    }
    const book = repo.loadStockSnapshot(db, catalog.map((p) => p.id));
    const quantities=stockBalances(book);
    return {
      items: catalog.map((p) => ({ sku: p.id, name: p.name, qty: quantities.get(p.id)??0, avgCost: book.avgCost[p.id] ?? 0 })),
      alerts: stockAlerts(book, catalog, localDate(Date.now())),
    };
  },
});

registerRoute({
  method: 'GET',
  path: '/api/purchases',
  permission: 'stock',
  handler: ({ db }) => repo.loadPurchases(db),
});

registerRoute({
  method: 'GET',
  path: '/api/promotions',
  permission: 'sale',
  handler: ({ db }) => {
    const all = repo.loadPromotions(db);
    return { promotions: all, active: activePromotions(all, Date.now()).map((r) => r.id) };
  },
});

registerRoute({
  method: 'GET',
  path: '/api/customers',
  permission: 'customers',
  handler: ({ db }) => {
    const rs = repo.loadReceivables(db);
    return { customers: repo.loadCustomers(db).map((c) => ({ ...c, balance: openBalance(rs, c.id) })) };
  },
});

registerRoute({method:'GET',path:'/api/customers/history',permission:'reports',handler:({db,user,url})=>{if(!can(user,'customers'))throw new AppError(403,'Sem permissão para consultar clientes');return customerHistory(db,url.searchParams.get('id')??'',Number(url.searchParams.get('before')??Number.MAX_SAFE_INTEGER));}});
