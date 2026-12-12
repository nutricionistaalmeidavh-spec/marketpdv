import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeCommand} from '../../server/commands.ts';
import {freshDb,makeUser,openCash,cmd} from './helpers.ts';
import {loadSales} from '../../server/modules/relatorios/vendas.ts';

test('devolução parcial estorna valor proporcional, repõe estoque e não duplica',()=>{
 const db=freshDb();try{const u=makeUser(db,'admin','admin');openCash(db,u,10000);
 const run=(a:string,d:unknown)=>executeCommand(db,u,cmd(a,d)).result as any;
 run('product.save',{id:'p',code:'1',eans:[],name:'Arroz',detail:'',category:'mercearia',price:1000,cost:500,unit:'un',minStock:0,active:true});
 run('stock.receive',{sku:'p',qty:5000,unitCost:500});
 const sale=run('sale.finalize',{items:[{productId:'p',name:'Arroz',unitPrice:1000,qty:3000}],discount:300,payments:[{method:'dinheiro',amount:2700}]});
 const c=cmd('sale.return',{saleId:sale.id,reason:'Produto devolvido',lines:[{itemId:'1',qty:1000,restock:true}]});
 const r=executeCommand(db,u,c).result as any;assert.equal(r.amount,900);assert.equal(executeCommand(db,u,c).replayed,true);
 assert.equal(db.prepare("SELECT SUM(qty) n FROM stock_moves WHERE sku='p'").get()?.n,3000);
 const reported=loadSales(db,0,Date.now()+10000)[0];assert.equal(reported.returned,900);assert.equal(reported.lines[0].restockedCost,500);assert.equal(reported.lines[0].returnedNet,900);
 assert.throws(()=>run('sale.return',{saleId:sale.id,reason:'Excesso',lines:[{itemId:'1',qty:3000,restock:true}]}),/saldo devolvível/);
 assert.throws(()=>run('sale.cancel',{saleId:sale.id,reason:'Cancelamento indevido'}),/devolução/);
 }finally{db.close();}
});

test('troca em dinheiro grava venda e devolução com diferença líquida e atomicidade',()=>{const db=freshDb();try{const u=makeUser(db,'admin','admin');openCash(db,u,10000);const run=(a:string,d:unknown)=>executeCommand(db,u,cmd(a,d)).result as any;for(const [id,price] of [['a',1000],['b',1500]] as const){run('product.save',{id,code:id,eans:[],name:id,detail:'',category:'mercearia',price,cost:500,unit:'un',minStock:0,active:true});run('stock.receive',{sku:id,qty:5000,unitCost:500});}const sale=run('sale.finalize',{items:[{productId:'a',name:'a',unitPrice:1000,qty:1000}],payments:[{method:'dinheiro',amount:1000}]});const d={saleId:sale.id,lines:[{itemId:'1',qty:1000,restock:true}],replacement:{sku:'b',qty:1000},reason:'Troca conferida',confirmed:true,difference:500};assert.throws(()=>run('sale.exchange',{...d,difference:1}),/Diferença/);assert.equal(db.prepare('SELECT COUNT(*) n FROM sales').get()?.n,1);const x=run('sale.exchange',d);assert.equal(x.difference,500);assert.equal(db.prepare('SELECT COUNT(*) n FROM sales').get()?.n,2);assert.equal(db.prepare("SELECT SUM(qty) n FROM stock_moves WHERE sku='a'").get()?.n,5000);assert.equal(db.prepare("SELECT SUM(qty) n FROM stock_moves WHERE sku='b'").get()?.n,4000);assert.equal(db.prepare('SELECT difference FROM sale_exchanges').get()?.difference,500);}finally{db.close();}});
