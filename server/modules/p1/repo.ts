// Leitura/gravação das tabelas P1 a partir dos modelos de domínio em src/features.
// Padrão: carregar o recorte necessário num "book", aplicar a regra pura e gravar só o que é novo.
import type { Db } from '../../db.ts';
import {PAY_METHODS, type ShiftSummary, type PayMethod, type CashBook, type CashMove, type Shift} from '../../../src/features/cash/shift.ts';
import type { CatalogProduct } from '../../../src/features/catalog/products.ts';
import type { Lot, StockBook, StockMove } from '../../../src/features/stock/ledger.ts';
import type { Payable, Purchase, PurchaseBook, Supplier } from '../../../src/features/purchases/purchases.ts';
import type { PromoRule } from '../../../src/features/promotions/promotions.ts';
import type { Customer, Receivable } from '../../../src/features/customers/customers.ts';

type Row = Record<string, any>;
const json = <T>(v: unknown, fallback: T): T => (typeof v === 'string' ? (JSON.parse(v) as T) : fallback);

// ---------- Caixa ----------
const toShift = (r: Row): Shift => ({
  id: r.id,
  terminal: r.terminal,
  operatorId: r.operator_id,
  opening: r.opening,
  openedAt: r.opened_at,
  blind: r.blind === 1,
  closedAt: r.closed_at ?? null,
  ...(r.closed_at != null
    ? {
        counted: r.counted,
        denominations: json(r.denominations, null),
        expected: r.expected,
        difference: r.difference,
        reconciliation: json(r.reconciliation, undefined),
        note: r.note ?? '',
      }
    : {}),
});

const toMove = (r: Row): CashMove => ({ id: r.id, shiftId: r.shift_id, kind: r.kind, method: r.method, amount: r.amount, reason: r.reason, ref: r.ref, at: r.at });

/** Turno aberto do terminal e seus movimentos (é tudo que as regras de caixa precisam). */
export function loadCashBook(db: Db, terminal: string, includeMoves = true): CashBook {
  const open = db.prepare('SELECT * FROM cash_shifts WHERE terminal = ? AND closed_at IS NULL').all(terminal) as Row[];
  const shifts = open.map(toShift);
  const moves = includeMoves && shifts.length
    ? (db.prepare('SELECT * FROM cash_moves WHERE shift_id = ? ORDER BY at, rowid').all(shifts[0].id) as Row[]).map(toMove)
    : [];
  return { shifts, moves };
}

/** Agrega no SQLite sem transportar o ledger para o renderer a cada consulta. */
export function readShiftSummary(db:Db,shift:Shift):ShiftSummary{
  const byMethod=Object.fromEntries(PAY_METHODS.map(m=>[m,0])) as Record<PayMethod,number>;
  let supplies=0,withdrawals=0;
  for(const r of db.prepare('SELECT kind,method,SUM(amount) amount FROM cash_moves WHERE shift_id=? GROUP BY kind,method').all(shift.id) as Row[]){
    if(r.kind==='suprimento')supplies+=r.amount;
    else if(r.kind==='sangria')withdrawals+=r.amount;
    else byMethod[r.method as PayMethod]+=(r.kind==='estorno'?-1:1)*r.amount;
  }
  const sales=Number(db.prepare("SELECT COUNT(DISTINCT ref) n FROM cash_moves WHERE shift_id=? AND kind='venda' AND ref IS NOT NULL AND ref<>''").get(shift.id)?.n??0);
  return {byMethod,supplies,withdrawals,sales,expectedCash:shift.opening+supplies-withdrawals+byMethod.dinheiro};
}
export function loadShift(db: Db, id: string): CashBook {
  const s = db.prepare('SELECT * FROM cash_shifts WHERE id = ?').get(id) as Row | undefined;
  if (!s) return { shifts: [], moves: [] };
  return { shifts: [toShift(s)], moves: (db.prepare('SELECT * FROM cash_moves WHERE shift_id = ? ORDER BY at, rowid').all(id) as Row[]).map(toMove) };
}

export function saveCashBook(db: Db, before: CashBook, after: CashBook, userId: string | null): void {
  const known = new Set(before.shifts.map((s) => s.id));
  for (const s of after.shifts) {
    if (!known.has(s.id)) {
      db.prepare('INSERT INTO cash_shifts(id,terminal,operator_id,opening,opened_at,blind) VALUES(?,?,?,?,?,?)').run(s.id, s.terminal, s.operatorId, s.opening, s.openedAt, s.blind ? 1 : 0);
    } else if (s.closedAt !== null && before.shifts.find((b) => b.id === s.id)?.closedAt === null) {
      db.prepare('UPDATE cash_shifts SET closed_at=?, counted=?, denominations=?, expected=?, difference=?, reconciliation=?, note=? WHERE id=? AND closed_at IS NULL').run(
        s.closedAt, s.counted ?? 0, JSON.stringify(s.denominations ?? null), s.expected ?? 0, s.difference ?? 0, s.reconciliation ? JSON.stringify(s.reconciliation) : null, s.note ?? '', s.id,
      );
    }
  }
  const oldMoves = new Set(before.moves.map((m) => m.id));
  const ins = db.prepare('INSERT INTO cash_moves(id,shift_id,kind,method,amount,reason,ref,at,user_id) VALUES(?,?,?,?,?,?,?,?,?)');
  for (const m of after.moves) if (!oldMoves.has(m.id)) ins.run(m.id, m.shiftId, m.kind, m.method, m.amount, m.reason, m.ref, m.at, userId);
}

// ---------- Produtos ----------
export function loadCatalog(db: Db, ids?: readonly string[]): CatalogProduct[] {
  if(ids && !ids.length)return [];
  if(ids && ids.length>500)return [...new Set(ids)].reduce<CatalogProduct[]>((out,_,i,all)=>{if(i%500===0)out.push(...loadCatalog(db,all.slice(i,i+500)));return out;},[]).sort((a,b)=>a.name.localeCompare(b.name));
  const where=ids?' WHERE product_id IN ('+ids.map(()=>'?').join(',')+')':'';
  const productWhere=ids?' WHERE id IN ('+ids.map(()=>'?').join(',')+')':'';
  const args=ids??[];
  const eans=new Map<string,string[]>();
  for(const r of db.prepare('SELECT ean, product_id FROM product_eans'+where+' ORDER BY rowid').all(...args) as Row[]){
    const list=eans.get(r.product_id)??[];list.push(r.ean);eans.set(r.product_id,list);
  }
  return (db.prepare('SELECT * FROM products'+productWhere+' ORDER BY name').all(...args) as Row[]).map(r=>({
    id:r.id,code:r.code,eans:eans.get(r.id)??[],name:r.name,detail:r.detail,category:r.category,price:r.price,cost:r.cost,
    unit:r.unit,minStock:r.min_stock,active:r.active===1,parentId:r.parent_id,tracksLots:r.tracks_lots===1,service:r.is_service===1,warrantyDays:r.warranty_days,
  }));
}

export function saveProduct(db: Db, p: CatalogProduct, now: number): void {
  db.prepare(
    `INSERT INTO products(id,code,name,detail,category,price,cost,unit,min_stock,active,parent_id,tracks_lots,is_service,warranty_days,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,detail=excluded.detail,category=excluded.category,price=excluded.price,cost=excluded.cost,
     unit=excluded.unit,min_stock=excluded.min_stock,active=excluded.active,parent_id=excluded.parent_id,tracks_lots=excluded.tracks_lots,is_service=excluded.is_service,warranty_days=excluded.warranty_days,updated_at=excluded.updated_at
     WHERE (products.code,products.name,products.detail,products.category,products.price,products.cost,products.unit,products.min_stock,products.active,products.parent_id,products.tracks_lots,products.is_service,products.warranty_days) IS NOT (excluded.code,excluded.name,excluded.detail,excluded.category,excluded.price,excluded.cost,excluded.unit,excluded.min_stock,excluded.active,excluded.parent_id,excluded.tracks_lots,excluded.is_service,excluded.warranty_days)`,
  ).run(p.id, p.code, p.name, p.detail, p.category, p.price, p.cost, p.unit, p.minStock, p.active ? 1 : 0, p.parentId ?? null, p.tracksLots ? 1 : 0, p.service ? 1 : 0, p.warrantyDays ?? 0, now);
  // EANs são cadastro (não movimento): a lista é substituída por um conjunto novo.
  const current = (db.prepare('SELECT ean FROM product_eans WHERE product_id = ?').all(p.id) as Row[]).map((r) => r.ean as string);
  const del = db.prepare('DELETE FROM product_eans WHERE ean = ?');
  for (const e of current) if (!p.eans.includes(e)) del.run(e);
  const ins = db.prepare('INSERT OR IGNORE INTO product_eans(ean, product_id) VALUES(?,?)');
  for (const e of p.eans) if(!current.includes(e)) ins.run(e, p.id);
}

// ---------- Estoque ----------
export function loadStock(db: Db, skus: readonly string[]): StockBook {
  if (!skus.length) return { lots: [], moves: [], avgCost: {} };
  if(skus.length>500){const out:StockBook={lots:[],moves:[],avgCost:{}};const ids=[...new Set(skus)];for(let i=0;i<ids.length;i+=500){const part=loadStock(db,ids.slice(i,i+500));out.lots.push(...part.lots);out.moves.push(...part.moves);Object.assign(out.avgCost,part.avgCost);}return out;}
  const marks = skus.map(() => '?').join(',');
  const lots: Lot[] = (db.prepare(`SELECT * FROM stock_lots WHERE sku IN (${marks})`).all(...skus) as Row[]).map((r) => ({
    id: r.id, sku: r.sku, lot: r.lot, manufactured: r.manufactured, expires: r.expires, cost: r.cost, receivedAt: r.received_at,
  }));
  const moves: StockMove[] = (db.prepare(`SELECT * FROM stock_moves WHERE sku IN (${marks}) ORDER BY at, rowid`).all(...skus) as Row[]).map((r) => ({
    id: r.id, sku: r.sku, kind: r.kind, qty: r.qty, unitCost: r.unit_cost, lotId: r.lot_id, reason: r.reason, ref: r.ref, at: r.at,
  }));
  const avgCost: Record<string, number> = {};
  for (const r of db.prepare(`SELECT sku, avg_cost FROM stock_cost WHERE sku IN (${marks})`).all(...skus) as Row[]) avgCost[r.sku] = r.avg_cost;
  return { lots, moves, avgCost };
}

/** Recorte de saldos para cálculo de novos movimentos; não usar para exibir histórico. */
export function loadStockSnapshot(db: Db, skus: readonly string[]): StockBook {
  if (!skus.length) return { lots: [], moves: [], avgCost: {} };
  if(skus.length>500){const out:StockBook={lots:[],moves:[],avgCost:{}};const ids=[...new Set(skus)];for(let i=0;i<ids.length;i+=500){const part=loadStockSnapshot(db,ids.slice(i,i+500));out.lots.push(...part.lots);out.moves.push(...part.moves);Object.assign(out.avgCost,part.avgCost);}return out;}
  const marks = skus.map(() => '?').join(',');
  const lots: Lot[] = (db.prepare(`SELECT * FROM stock_lots WHERE sku IN (${marks})`).all(...skus) as Row[]).map((r) => ({
    id: r.id, sku: r.sku, lot: r.lot, manufactured: r.manufactured, expires: r.expires, cost: r.cost, receivedAt: r.received_at,
  }));
  const moves: StockMove[] = (db.prepare(`SELECT sku,lot_key,qty FROM stock_balance WHERE sku IN (${marks}) AND qty<>0`).all(...skus) as Row[]).map(r=>({id:'snapshot:'+JSON.stringify([r.sku,r.lot_key]),sku:r.sku,kind:'ajuste',qty:r.qty,unitCost:0,lotId:r.lot_key||null,reason:'Saldo consolidado',ref:null,at:0}));
  const avgCost: Record<string, number> = {};
  for (const r of db.prepare(`SELECT sku, avg_cost FROM stock_cost WHERE sku IN (${marks})`).all(...skus) as Row[]) avgCost[r.sku] = r.avg_cost;
  return { lots, moves, avgCost };
}

export function saveStock(db: Db, before: StockBook, after: StockBook, userId: string | null): void {
  const lotIds = new Set(before.lots.map((l) => l.id));
  const insLot = db.prepare('INSERT INTO stock_lots(id,sku,lot,manufactured,expires,cost,received_at) VALUES(?,?,?,?,?,?,?)');
  for (const l of after.lots) if (!lotIds.has(l.id)) insLot.run(l.id, l.sku, l.lot, l.manufactured, l.expires, l.cost, l.receivedAt);
  const moveIds = new Set(before.moves.map((m) => m.id));
  const insMove = db.prepare('INSERT INTO stock_moves(id,sku,kind,qty,unit_cost,lot_id,reason,ref,at,user_id) VALUES(?,?,?,?,?,?,?,?,?,?)');
  for (const m of after.moves) if (!moveIds.has(m.id)) insMove.run(m.id, m.sku, m.kind, m.qty, m.unitCost, m.lotId, m.reason, m.ref, m.at, userId);
  const upCost = db.prepare('INSERT INTO stock_cost(sku, avg_cost) VALUES(?,?) ON CONFLICT(sku) DO UPDATE SET avg_cost = excluded.avg_cost');
  for (const [sku, cost] of Object.entries(after.avgCost)) if (before.avgCost[sku] !== cost) upCost.run(sku, cost);
}

// ---------- Compras ----------
export function loadPurchases(db: Db): PurchaseBook {
  const suppliers: Supplier[] = (db.prepare('SELECT * FROM suppliers ORDER BY name').all() as Row[]).map((r) => ({
    id: r.id, name: r.name, document: r.document, phone: r.phone, email: r.email, active: r.active === 1,
  }));
  const purchases: Purchase[] = (db.prepare('SELECT data FROM purchases ORDER BY created_at').all() as Row[]).map((r) => JSON.parse(r.data));
  const payables: Payable[] = (db.prepare(`SELECT p.*,CASE WHEN f.id IS NULL THEN p.paid WHEN f.cancelled=1 THEN p.amount ELSE (CASE WHEN p.amount<0 THEN -1 ELSE 1 END)*COALESCE((SELECT SUM(amount) FROM fin_settlements WHERE account_id=f.id),0) END AS effective_paid FROM payables p LEFT JOIN fin_accounts f ON f.request_id='compra:'||p.id ORDER BY p.due`).all() as Row[]).map((r) => ({
    id: r.id, purchaseId: r.purchase_id, supplierId: r.supplier_id, description: r.description, amount: r.amount, due: r.due, paid: r.effective_paid, kind: r.kind,
  }));
  return { suppliers, purchases, payables };
}

export function savePurchases(db: Db, before: PurchaseBook, after: PurchaseBook, now: number): void {
  const oldSuppliers=new Map(before.suppliers.map(x=>[x.id,x]));
  const oldPurchases=new Map(before.purchases.map(x=>[x.id,x]));
  for (const s of after.suppliers) {
    const b = oldSuppliers.get(s.id);
    if (b && JSON.stringify(b) === JSON.stringify(s)) continue;
    db.prepare(
      `INSERT INTO suppliers(id,name,document,phone,email,active) VALUES(?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name,document=excluded.document,phone=excluded.phone,email=excluded.email,active=excluded.active`,
    ).run(s.id, s.name, s.document, s.phone, s.email, s.active ? 1 : 0);
  }
  for (const p of after.purchases) {
    const b = oldPurchases.get(p.id);
    if (b && JSON.stringify(b) === JSON.stringify(p)) continue;
    db.prepare(
      `INSERT INTO purchases(id,supplier_id,data,status,created_at,updated_at) VALUES(?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET supplier_id=excluded.supplier_id,data=excluded.data,status=excluded.status,updated_at=excluded.updated_at`,
    ).run(p.id, p.supplierId, JSON.stringify(p), p.status, p.createdAt, now);
  }
  const known = new Set(before.payables.map((x) => x.id));
  const ins = db.prepare('INSERT INTO payables(id,purchase_id,supplier_id,description,amount,due,paid,kind,created_at) VALUES(?,?,?,?,?,?,?,?,?)');
  for (const x of after.payables) if (!known.has(x.id)) ins.run(x.id, x.purchaseId, x.supplierId, x.description, x.amount, x.due, x.paid, x.kind, now);
}

// ---------- Promoções, clientes ----------
export const loadPromotions = (db: Db): PromoRule[] => (db.prepare('SELECT data FROM promotions ORDER BY id').all() as Row[]).map((r) => JSON.parse(r.data));

export function savePromotion(db: Db, r: PromoRule, now: number): void {
  db.prepare('INSERT INTO promotions(id,data,active,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,active=excluded.active,updated_at=excluded.updated_at WHERE promotions.data IS NOT excluded.data OR promotions.active IS NOT excluded.active').run(
    r.id, JSON.stringify(r), r.active ? 1 : 0, now,
  );
}

export const loadCustomers = (db: Db): Customer[] =>
  (db.prepare('SELECT * FROM customers ORDER BY name COLLATE NOCASE').all() as Row[]).map((r) => ({
    id: r.id, name: r.name, cpf: r.cpf, phone: r.phone, addresses: JSON.parse(r.addresses), creditLimit: r.credit_limit, active: r.active === 1,
  }));

export function saveCustomer(db: Db, c: Customer, now: number): void {
  db.prepare(
    `INSERT INTO customers(id,name,cpf,phone,addresses,credit_limit,active,created_at) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name,cpf=excluded.cpf,phone=excluded.phone,addresses=excluded.addresses,credit_limit=excluded.credit_limit,active=excluded.active
     WHERE (customers.name,customers.cpf,customers.phone,customers.addresses,customers.credit_limit,customers.active) IS NOT (excluded.name,excluded.cpf,excluded.phone,excluded.addresses,excluded.credit_limit,excluded.active)`,
  ).run(c.id, c.name, c.cpf, c.phone, JSON.stringify(c.addresses), c.creditLimit, c.active ? 1 : 0, now);
}

export const loadReceivables = (db: Db, customerId?: string): Receivable[] =>
  (db.prepare(`SELECT r.*,CASE WHEN f.id IS NULL THEN r.paid WHEN f.cancelled=1 THEN r.amount ELSE r.amount-f.amount+COALESCE((SELECT SUM(amount) FROM fin_settlements WHERE account_id=f.id),0) END AS effective_paid FROM receivables r LEFT JOIN fin_accounts f ON f.request_id=r.id ${customerId?'WHERE r.customer_id=?':''} ORDER BY r.due`).all(...(customerId?[customerId]:[])) as Row[]).map((r) => ({ id: r.id, customerId: r.customer_id, saleId: r.sale_id, amount: r.amount, paid: r.effective_paid, due: r.due, createdAt: r.created_at }));

export function saveReceivables(db: Db, before: readonly Receivable[], after: readonly Receivable[]): void {
  const old=new Map(before.map(x=>[x.id,x]));
  for (const r of after) {
    const b = old.get(r.id);
    if (!b)
      db.prepare('INSERT INTO receivables(id,customer_id,sale_id,amount,paid,due,created_at) VALUES(?,?,?,?,?,?,?)').run(r.id, r.customerId, r.saleId, r.amount, r.paid, r.due, r.createdAt);
    else if (b.paid !== r.paid) db.prepare('UPDATE receivables SET paid = ? WHERE id = ?').run(r.paid, r.id);
  }
}
