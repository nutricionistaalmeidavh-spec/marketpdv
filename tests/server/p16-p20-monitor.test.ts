import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeCommand} from '../../server/commands.ts';
import {freshDb,makeUser,openCash,cmd} from './helpers.ts';
import {checkFinancialIntegrity} from '../../server/modules/financeiro/integrity.ts';
import {dailyClosing,generateDailyClosing,operationalAlerts} from '../../server/modules/operacao/monitor.ts';
const setup=()=>{
 const db=freshDb(),u=makeUser(db,'admin','admin');openCash(db,u);
 const run=(action:string,data:unknown)=>executeCommand(db,u,cmd(action,data)).result;
 run('product.save',{id:'p',code:'1',name:'Arroz',detail:'',category:'mercearia',eans:[],price:1000,cost:500,unit:'un',minStock:0,active:true});
 run('stock.receive',{sku:'p',qty:5000,unitCost:500});
 const sale=run('sale.finalize',{items:[{productId:'p',name:'Arroz',unitPrice:1000,qty:1000}],payments:[{method:'dinheiro',amount:1500}]}) as {id:string};
 return {db,u,sale};
};
test('auditoria concilia dinheiro líquido, estoque e totais, e sinaliza divergências sem modificar dados',()=>{
 const {db,sale}=setup();try{
 const clean=checkFinancialIntegrity(db);assert.ok(Object.values(clean).every(n=>n===0));
 db.prepare('UPDATE stock_balance SET qty=qty+1000 WHERE sku=?').run('p');
 db.prepare("INSERT INTO cash_moves(id,shift_id,kind,method,amount,reason,ref,at) SELECT 'extra',id,'venda','pix',50,'teste',?,? FROM cash_shifts LIMIT 1").run(sale.id,Date.now());
 const invalid=checkFinancialIntegrity(db);assert.equal(invalid.cashMismatch,1);assert.equal(invalid.stockBalanceMismatch,1);assert.equal(db.prepare("SELECT qty FROM stock_balance WHERE sku='p'").get()?.qty,5000);
 }finally{db.close();}
});
test('fechamento diário é persistido uma vez e não conta troco como receita',()=>{
 const {db}=setup();try{
 const at=Number(db.prepare('SELECT created_at FROM sales').get()?.created_at);
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date(at));
 const r=dailyClosing(db,day);assert.equal(r.revenue,1000);assert.equal(r.payments.dinheiro,1000);
 assert.equal(generateDailyClosing(db,day,at+1000),true);assert.equal(generateDailyClosing(db,day,at+2000),false);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM daily_closings').get()?.n,1);
 }finally{db.close();}
});
test('alerta de ruptura/demanda e estoque parado não gera movimentação',()=>{
 const {db}=setup();try{
 const now=Date.now();const alerts=operationalAlerts(db,now,{stock:true,finance:false,cash:false});
 assert.ok(Array.isArray(alerts.inventory));assert.ok(Array.isArray(alerts.demand));assert.equal(alerts.overdue,null);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM sales').get()?.n,1);
 }finally{db.close();}
});
