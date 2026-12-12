import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeCommand} from '../../server/commands.ts';
import {loadSales} from '../../server/modules/relatorios/vendas.ts';
import {cardSchedule} from '../../src/features/financeiro/cartao.ts';
import {freshDb,makeUser,cmd,openCash} from './helpers.ts';
test('taxas absorvidas, parcelas e adquirente são congelados na venda, mesmo após mudar configuração',()=>{
 const db=freshDb();try{
 const u=makeUser(db,'admin','admin');openCash(db,u);
 const run=(action:string,data:unknown)=>executeCommand(db,u,cmd(action,data)).result;
 run('product.save',{id:'p',code:'1',name:'Arroz',detail:'',category:'mercearia',eans:[],price:10000,cost:5000,unit:'un',minStock:0,active:true});
 run('card.configure',{name:'Adquirente A',creditBps:300,debitBps:100,creditDays:30,debitDays:2});
 const input={items:[{productId:'p',name:'Arroz',unitPrice:10000,qty:1000}],payments:[{method:'credito',amount:10000,installments:3}]};
 run('sale.finalize',input);
 run('card.configure',{name:'Adquirente B',creditBps:500,debitBps:200,creditDays:20,debitDays:1});
 const [sale]=loadSales(db,0,Date.now()+1000);
 assert.equal(sale.payments[0].fee,300);assert.equal(sale.payments[0].installments,3);assert.equal(sale.payments[0].acquirer,'Adquirente A');
 const schedule=cardSchedule(sale,'2026-12-12');
 assert.equal(schedule.length,3);assert.equal(schedule.reduce((n,p)=>n+p.net,0),9700);
 assert.equal(schedule[0].due,'2027-01-11');
 assert.throws(()=>run('sale.finalize',{...input,payments:[{method:'debito',amount:10000,installments:2}]}),/Parcelamento/);
 }finally{db.close();}
});
