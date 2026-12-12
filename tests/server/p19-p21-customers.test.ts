import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freshDb,makeUser,openCash,cmd,PASS,startServer} from './helpers.ts';
import {executeCommand} from '../../server/commands.ts';
import {customerHistory} from '../../server/modules/relatorios/customers.ts';
import {loadSales} from '../../server/modules/relatorios/vendas.ts';
import {customerProfiles,rankProducts} from '../../src/features/relatorios/commercial.ts';
import {salesReport} from '../../src/features/relatorios/analise.ts';
test('histórico e perfil de clientes homônimos usa ID e exclui atribuição pelo nome',async()=>{
 const db=freshDb();const u=makeUser(db,'admin','admin');makeUser(db,'cashier','cashier');openCash(db,u);
 const run=(action:string,data:unknown)=>executeCommand(db,u,cmd(action,data)).result;
 try{
 for(const id of ['a','b'])run('customer.save',{id,name:'Maria Silva',cpf:'',phone:'',addresses:[],creditLimit:0,active:true});
 run('product.save',{id:'p',code:'1',name:'Arroz',detail:'',category:'mercearia',eans:[],price:1000,cost:500,unit:'un',minStock:0,active:true});
 const input={customer:'Maria Silva',items:[{productId:'p',name:'Arroz',unitPrice:1000,qty:1000}],payments:[{method:'dinheiro',amount:1000}]};
 run('sale.finalize',{...input,customerId:'a'});run('sale.finalize',{...input,customerId:'b'});run('sale.finalize',input);
 assert.equal(customerHistory(db,'a').rows.length,1);assert.equal(customerHistory(db,'b').rows.length,1);
 assert.throws(()=>run('sale.finalize',{...input,customerId:'nao-existe'}),/Cliente/);
 const sales=loadSales(db,0,Date.now()+1000);
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());
 const profiles=customerProfiles(sales,{from:day,to:day});
 assert.equal(profiles.length,2);assert.equal(profiles[0].count,1);
 const rows=rankProducts(salesReport(sales,{from:day,to:day}).products,'margin');
 assert.equal(rows[0].class,'A');assert.equal(rows[0].value,1500);
 const s=await startServer(db);try{const cashier=s.client();await cashier.post('/api/auth/login',{username:'cashier',password:PASS});assert.equal((await cashier.get('/api/customers/history?id=a')).status,403);
 const admin=s.client();await admin.post('/api/auth/login',{username:'admin',password:PASS});assert.equal((await admin.get('/api/customers/history?id=a')).body.rows.length,1);}finally{await s.close();}
 }finally{db.close();}
});
