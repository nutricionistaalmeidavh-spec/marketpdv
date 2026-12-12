import type {Db} from '../../db.ts';
import {registerCommand} from '../../commands.ts';
import {check} from '../../errors.ts';
import {localDate,addDays,addMonths,isDate,allocateCents} from '../../../src/features/shared/rules.ts';
type Candidate={saleId:string;number:number;line:number;installment:number;of:number;acquirer:string;due:string;expected:number};
type Ref={saleId:string;line:number;installment:number};
const key=(r:Ref)=>JSON.stringify([r.saleId,r.line,r.installment]);
/** Returned/cancelled sales require manual adjustment outside this flow; never guess a refund allocation. */
function rows(db:Db,from:number,to:number,saleId?:string):Candidate[]{
 const sql=`SELECT s.id,s.number,s.created_at,p.line,p.method,p.amount,p.fee_cents,p.installments,p.acquirer,p.first_due_days
 FROM sales s JOIN sale_payments p ON p.sale_id=s.id
 WHERE ${saleId?'s.id=?':'s.created_at>=? AND s.created_at<?'} AND p.acquirer IS NOT NULL AND p.fee_cents IS NOT NULL AND p.first_due_days IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM sale_cancellations c WHERE c.sale_id=s.id) AND NOT EXISTS(SELECT 1 FROM sale_returns r WHERE r.sale_id=s.id)`;
 const selected=db.prepare(sql).all(...(saleId?[saleId]:[from,to]));
 const result:Candidate[]=[];
 for(const r of selected){
 const n=r.method==='credito'?Number(r.installments??1):1;
 const net=Number(r.amount)-Number(r.fee_cents),parts=allocateCents(Array(n).fill(1),net);
 const first=addDays(localDate(Number(r.created_at)),Number(r.first_due_days));
 for(let i=0;i<n;i++)if(parts[i]>0)result.push({saleId:String(r.id),number:Number(r.number),line:Number(r.line),installment:i+1,of:n,acquirer:String(r.acquirer),due:addMonths(first,i),expected:parts[i]});
 }
 return result;
}
export function cardPayoutCandidates(db:Db,from:string,to:string){
 check(isDate(from)&&isDate(to)&&from<=to&&Date.parse(to)-Date.parse(from)<=93*86400000,'Período inválido (máximo 93 dias)');
 const start=(d:string)=>Date.parse(d+'T00:00:00-03:00');
 const done=new Set(db.prepare('SELECT sale_id,payment_line,installment FROM card_payout_lines').all().map(r=>key({saleId:String(r.sale_id),line:Number(r.payment_line),installment:Number(r.installment)})));
 return rows(db,start(addDays(from,-400)),start(addDays(to,1))).filter(r=>r.due>=from&&r.due<=to&&!done.has(key(r))).sort((a,b)=>a.due.localeCompare(b.due)||a.number-b.number||a.line-b.line||a.installment-b.installment);
}
registerCommand({action:'finance.cardPayout',permission:'finance',parse:v=>{
 const d=(v??{}) as {entryId?:unknown;allocations?:unknown;reason?:unknown};
 check(typeof d.entryId==='string'&&d.entryId.length<=64&&Array.isArray(d.allocations)&&d.allocations.length>0&&d.allocations.length<=500,'Selecione os recebíveis do repasse');
 const allocations=d.allocations.map(x=>{const r=(x??{}) as Ref;check(typeof r.saleId==='string'&&r.saleId.length<=64&&Number.isSafeInteger(r.line)&&r.line>0&&Number.isSafeInteger(r.installment)&&r.installment>=1&&r.installment<=12,'Parcela inválida');return {saleId:r.saleId,line:r.line,installment:r.installment};});
 check(new Set(allocations.map(key)).size===allocations.length,'Parcela repetida');
 check(d.reason===undefined||typeof d.reason==='string'&&d.reason.length<=250,'Motivo inválido');
 return {entryId:d.entryId,allocations,reason:typeof d.reason==='string'?d.reason.trim():''};
},run:({db,user,now},d)=>{
 const entry=db.prepare('SELECT amount,status FROM fin_bank_entries WHERE id=?').get(d.entryId);
 check(entry&&entry.status==='pendente'&&Number(entry.amount)>0,'Depósito indisponível ou já conciliado');
 const bySale=new Map<string,Candidate[]>();
 const selected=d.allocations.map(r=>{
 let group=bySale.get(r.saleId);if(!group){group=rows(db,0,0,r.saleId);bySale.set(r.saleId,group);}
 const item=group.find(x=>key(x)===key(r));
 check(item&&!db.prepare('SELECT 1 FROM card_payout_lines WHERE sale_id=? AND payment_line=? AND installment=?').get(r.saleId,r.line,r.installment),'Recebível indisponível ou já conciliado');return item;
 });
 check(selected.every(r=>r.acquirer===selected[0].acquirer),'Concilie uma adquirente por depósito');
 const expected=selected.reduce((n,r)=>n+r.expected,0),actual=Number(entry.amount);
 check(expected<=100000000,'Total do lote acima do limite');
 check(expected===actual||d.reason.length>=5,'Informe o motivo da diferença entre previsão e extrato');
 const parts=allocateCents(selected.map(r=>r.expected),actual);
 const insert=db.prepare('INSERT INTO card_payout_lines(bank_entry_id,sale_id,payment_line,installment,acquirer,expected,actual,reason,created_at,user_id) VALUES(?,?,?,?,?,?,?,?,?,?)');
 selected.forEach((r,i)=>insert.run(d.entryId,r.saleId,r.line,r.installment,r.acquirer,r.expected,parts[i],d.reason,now,user.id));
 db.prepare("UPDATE fin_bank_entries SET status='conciliado',note=? WHERE id=?").run('Repasse '+selected[0].acquirer,d.entryId);
 return {id:d.entryId,expected,actual,count:selected.length};
},entity:d=>d.entryId,auditDetail:(_d,r)=>r});
