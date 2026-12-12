import type {Db} from '../../db.ts';
import {localDate,addDays,isDate} from '../../../src/features/shared/rules.ts';
import {loadCatalog,loadStockSnapshot} from '../p1/repo.ts';
import {stockAlerts} from '../../../src/features/stock/ledger.ts';
import {defaultPorts} from '../integracao.ts';
import {giroDiario} from '../compras/sugestao.ts';
import {loadSales} from '../relatorios/vendas.ts';
import {salesReport} from '../../../src/features/relatorios/analise.ts';
import {check} from '../../errors.ts';
const start=(d:string)=>Date.parse(d+'T00:00:00-03:00');
export function dailyClosing(db:Db,day:string){
 check(isDate(day),'Dia inválido');
 const report=salesReport(loadSales(db,start(day),start(addDays(day,1))),{from:day,to:day});
 const shifts=db.prepare('SELECT COUNT(*) n,COALESCE(SUM(difference),0) difference FROM cash_shifts WHERE closed_at>=? AND closed_at<?').get(start(day),start(addDays(day,1)));
 return {day,revenue:report.revenue,returns:report.returned,sales:report.count,cancelled:report.cancelled,fees:report.fees,margin:report.margin,payments:Object.fromEntries(report.payments.map(p=>[p.key,p.revenue])),closedShifts:Number(shifts?.n??0),cashDifference:Number(shifts?.difference??0)};
}
export function generateDailyClosing(db:Db,day:string,now=Date.now()){
 if(db.prepare('SELECT 1 FROM daily_closings WHERE day=?').get(day))return false;
 const r=dailyClosing(db,day);
 return Number(db.prepare('INSERT OR IGNORE INTO daily_closings(day,generated_at,data) VALUES(?,?,?)').run(day,now,JSON.stringify(r)).changes)>0;
}
/** Reconstitui os últimos 30 dias úteis de registro em lotes; não depende de internet. */
export function runDailyClosings(db:Db,now=Date.now()){
 const today=localDate(now),yesterday=addDays(today,-1),oldest=addDays(today,-30);
 const first=db.prepare('SELECT MIN(created_at) at FROM sales').get()?.at;
 if(typeof first!=='number')return;
 const from=localDate(first)>oldest?localDate(first):oldest;
 for(let day=from;day<=yesterday;day=addDays(day,1))generateDailyClosing(db,day,now);
}
export function operationalAlerts(db:Db,now:number,permissions:{stock:boolean;finance:boolean;cash:boolean}){
 const today=localDate(now);
 const catalog=permissions.stock?loadCatalog(db).filter(p=>p.active):[];
 const book=permissions.stock?loadStockSnapshot(db,catalog.map(p=>p.id)):null;
 const inventory=book?stockAlerts(book,catalog,today).slice(0,100):[];
 const demand=permissions.stock?defaultPorts.purchaseInputs(db,28).map(p=>{
  const daily=giroDiario(p),days=daily>0?Math.floor(Math.max(0,p.estoqueMilli)/daily):null;
  return {id:p.productId,name:p.name,stock:p.estoqueMilli,daily,forecast28:daily*28,days,stagnant:p.estoqueMilli>0&&p.vendasDiarias.every(x=>x===0)};
 }).filter(p=>p.stagnant||p.days!==null&&p.days<=14||p.stock<=0).sort((a,b)=>(a.days??99999)-(b.days??99999)).slice(0,100):[];
 const categories=permissions.stock?[...new Set(catalog.map(p=>p.category))].map(category=>({category,last:db.prepare("SELECT MAX(closed_at) at FROM inventory_sessions WHERE kind='inventario' AND (category=? OR category IS NULL)").get(category)?.at??null})).filter(c=>c.last==null||Number(c.last)<now-30*86400000).slice(0,30):[];
 const overdue=permissions.finance?db.prepare(`SELECT f.id,f.name,f.kind,f.category,f.due,f.amount-COALESCE((SELECT SUM(t.amount) FROM fin_settlements t WHERE t.account_id=f.id),0) balance FROM fin_accounts f WHERE f.cancelled=0 AND f.due<? AND f.amount>COALESCE((SELECT SUM(t.amount) FROM fin_settlements t WHERE t.account_id=f.id),0) ORDER BY f.due LIMIT 100`).all(today):null;
 const cash=permissions.cash?db.prepare("SELECT id,closed_at,difference FROM cash_shifts WHERE closed_at>=? AND difference<>0 ORDER BY closed_at DESC LIMIT 100").all(start(addDays(today,-30))):null;
 return {today,inventory,demand,categories,overdue,cash};
}
