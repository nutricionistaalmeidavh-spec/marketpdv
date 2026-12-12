import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freshDb,makeUser,openCash,cmd} from './helpers.ts';
import {executeCommand} from '../../server/commands.ts';
import {cardPayoutCandidates} from '../../server/modules/pagamentos/card-payouts.ts';
import {loadSales} from '../../server/modules/relatorios/vendas.ts';
import {localDate,addDays} from '../../src/features/shared/rules.ts';
test('múltiplas adquirentes, repasse real OFX em lote e prevenção de duplicidade',()=>{
 const db=freshDb(),u=makeUser(db,'admin','admin');openCash(db,u);
 const run=(action:string,data:unknown)=>executeCommand(db,u,cmd(action,data)).result;
 try{
 run('product.save',{id:'p',code:'1',name:'Arroz',detail:'',category:'mercearia',eans:[],price:10000,cost:5000,unit:'un',minStock:0,active:true});
 for(const [name,creditBps] of [['A',300],['B',500]] as const)run('card.configure',{name,creditBps,debitBps:100,creditDays:30,debitDays:1});
 for(const acquirer of ['A','A','B'])run('sale.finalize',{items:[{productId:'p',name:'Arroz',unitPrice:10000,qty:1000}],payments:[{method:'credito',amount:10000,acquirer}]});
 const sales=loadSales(db,0,Date.now()+1000);
 assert.deepEqual(sales.map(x=>x.payments[0].fee),[300,300,500]);
 const day=localDate(Date.now()),rows=cardPayoutCandidates(db,day,addDays(day,60));
 const selected=rows.filter(x=>x.acquirer==='A');
 assert.equal(selected.length,2);
 run('finance.bankSave',{id:'bank',name:'Banco',opening:0});
 db.prepare("INSERT INTO fin_bank_entries(id,bank_id,fitid,date,amount,description,status,imported_at) VALUES('dep','bank','fit',?,19400,'Repasse A','pendente',?)").run(addDays(day,30),Date.now());
 const allocations=selected.map(x=>({saleId:x.saleId,line:x.line,installment:x.installment}));
 run('finance.cardPayout',{entryId:'dep',allocations});
 assert.equal(db.prepare("SELECT status FROM fin_bank_entries WHERE id='dep'").get()?.status,'conciliado');
 assert.equal(db.prepare('SELECT SUM(actual) n FROM card_payout_lines').get()?.n,19400);
 assert.equal(cardPayoutCandidates(db,day,addDays(day,60)).length,1);
 assert.throws(()=>run('finance.cardPayout',{entryId:'dep',allocations}),/indisponível|conciliado/);
 }finally{db.close();}
});
