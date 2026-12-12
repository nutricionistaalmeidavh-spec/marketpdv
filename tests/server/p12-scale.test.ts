import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freshDb,makeUser,cmd,openCash} from './helpers.ts';
import {executeCommand} from '../../server/commands.ts';
import {transaction,nextNumber} from '../../server/db.ts';
import {loadCatalog,loadCashBook,loadStockSnapshot,readShiftSummary,saveProduct} from '../../server/modules/p1/repo.ts';
import {shiftSummary} from '../../src/features/cash/shift.ts';
import {stockBalances,stockAlerts} from '../../src/features/stock/ledger.ts';
import {loadSales} from '../../server/modules/relatorios/vendas.ts';
test('100 mil vendas históricas completas, 10 mil SKUs e 100 novas vendas pela API de comandos',()=>{
 const db=freshDb();try{
 const u=makeUser(db,'admin','admin'),v=makeUser(db,'caixa','cashier');openCash(db,u,0);openCash(db,v,0);
 const shifts=[loadCashBook(db,u.id,false).shifts[0],loadCashBook(db,v.id,false).shifts[0]];
 const now=Date.now(),start=performance.now();
 transaction(db,()=>{
  const p=db.prepare("INSERT INTO products(id,code,name,detail,category,price,cost,unit,min_stock,active,updated_at) VALUES(?,?,?,'','mercearia',100,50,'un',0,1,?)");
  const m=db.prepare("INSERT INTO stock_moves(id,sku,kind,qty,unit_cost,reason,at) VALUES(?,?,'entrada',20000,50,'Carga',?)");
  for(let i=0;i<10000;i++){p.run('p'+i,'c'+i,'Produto '+i,now);m.run('entrada'+i,'p'+i,now);}
  const sale=db.prepare("INSERT INTO sales(id,number,command_id,operator_id,operator_name,item_count,subtotal,discount,total,paid,change,created_at) VALUES(?,?,?,?,?,1000,100,0,100,100,0,?)");
  const item=db.prepare("INSERT INTO sale_items(sale_id,line,product_id,name,unit_price,qty,total,cost_snapshot,category_snapshot,unit_snapshot) VALUES(?,1,?,?,100,1000,100,50,'mercearia','un')");
  const pay=db.prepare("INSERT INTO sale_payments(sale_id,line,method,amount) VALUES(?,1,'dinheiro',100)");
  const cash=db.prepare("INSERT INTO cash_moves(id,shift_id,kind,method,amount,reason,ref,at,user_id) VALUES(?,?,'venda','dinheiro',100,'Venda',?,?,?)");
  const stock=db.prepare("INSERT INTO stock_moves(id,sku,kind,qty,unit_cost,reason,ref,at,user_id) VALUES(?,?,'venda',-1000,50,'Venda',?,?,?)");
  for(let i=0;i<100000;i++){const id='hist'+i,sku='p'+(i%10000),user=i%2?v:u,shift=shifts[i%2];sale.run(id,i+1,'cmd'+i,user.id,user.name,now-1000);item.run(id,sku,'Produto '+(i%10000));pay.run(id);cash.run(id,shift.id,id,now-1000,user.id);stock.run(id,sku,id,now-1000,user.id);}
  db.prepare("INSERT INTO counters(key,value) VALUES('sale',100000) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
 });
 const catalog=loadCatalog(db);assert.equal(catalog.length,10000);const book=loadStockSnapshot(db,catalog.map(p=>p.id));assert.equal(stockBalances(book).get('p0'),10000);assert.equal(stockAlerts(book,catalog,new Date(now).toISOString().slice(0,10)).length,0);
 for(const shift of shifts)assert.deepEqual(readShiftSummary(db,shift),shiftSummary(loadCashBook(db,shift.terminal),shift));
 const loaded=performance.now();
 for(let i=0;i<100;i++){const user=i%2?v:u;const request=cmd('sale.finalize',{items:[{productId:'p'+i,name:'Produto '+i,unitPrice:100,qty:1000}],payments:[{method:'dinheiro',amount:100}]});const result=executeCommand(db,user,request);assert.equal((result.result as {number:number}).number,100001+i);assert.equal(executeCommand(db,user,request).replayed,true);}
 const after=performance.now();const records=loadSales(db,0,Date.now()+10000);assert.equal(records.length,100100);assert.equal(records.reduce((n,s)=>n+s.total,0),10010000);assert.equal(db.prepare("SELECT SUM(qty) n FROM stock_balance").get()?.n,99900000);assert.equal(db.prepare("PRAGMA quick_check").get()?.quick_check,'ok');
 console.log('P12_SCALE '+JSON.stringify({products:catalog.length,sales:records.length,fixtureAndQueriesMs:Math.round(loaded-start),newSalesMs:Math.round(after-loaded),reportsMs:Math.round(performance.now()-after)}));
 }finally{db.close();}
});
