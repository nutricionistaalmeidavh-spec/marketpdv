// Mercado Pago Point Orders API, opcional. Nenhum dado de cartão é capturado pelo PDV.
// https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/overview
import {getSetting,setSetting,type Db} from '../../db.ts';
import {AppError,check} from '../../errors.ts';
export type Method='credito'|'debito';
type Config={enabled:boolean,terminal:string,token:string};
type Row={id:string,user_id:string,amount:number,method:Method,installments:number,terminal:string,status:string,order_id:string|null,payment_id:string|null,sale_id:string|null};
type PointOrder={id:string,type?:string,external_reference:string,status:string,config?:{point?:{terminal_id?:string}},transactions?:{payments?:{id:string,amount:string,paid_amount?:string,status:string,status_detail?:string,payment_method?:{type:string,installments?:number|string}}[]}};
export type Http=(path:string,options:RequestInit)=>Promise<PointOrder>;
export const pointConfig=(db:Db)=>getSetting<Config>(db,'point',{enabled:false,terminal:'',token:''});
const row=(db:Db,id:string)=>db.prepare('SELECT * FROM checkout_point WHERE id=?').get(id) as Row|undefined;
export const pointEnabled=(db:Db)=>pointConfig(db).enabled;
const terminalStatus=new Set(['failed','canceled','expired','refunded']);
export const discardablePoint=(db:Db,id:string,userId:string)=>{const r=row(db,id);return !r||(r.user_id===userId&&!r.sale_id&&terminalStatus.has(r.status));};
const type=(m:Method)=>m==='credito'?'credit_card':'debit_card';
const cents=(v:unknown)=>typeof v==='string'&&/^\d{1,9}(\.\d{1,2})?$/.test(v)?Math.round(Number(v)*100):null;
const output=(r:Row)=>({id:r.id,amountCents:r.amount,method:r.method,installments:r.installments,status:r.status,orderId:r.order_id});
export function configurePoint(db:Db,c:Config){check(!db.prepare("SELECT 1 FROM checkout_point WHERE sale_id IS NULL AND status NOT IN ('failed','canceled','expired','refunded') LIMIT 1").get(),'Resolva cobranças Point em andamento antes de alterar a configuração');if(c.enabled){check(/^[A-Za-z0-9_-]{3,120}__[A-Za-z0-9_-]{3,120}$/.test(c.terminal),'Terminal Point inválido');check(c.token.length>=16&&c.token.length<=300,'Access Token inválido');}setSetting(db,'point',c);}
function transport(db:Db):Http{
 const c=pointConfig(db);check(c.enabled&&c.token,'Point não configurado');
 return async(path,options)=>{try{const r=await fetch('https://api.mercadopago.com'+path,{...options,redirect:'error',signal:AbortSignal.timeout(15000),headers:{...options.headers,Authorization:'Bearer '+c.token,'Content-Type':'application/json'}});if(!r.ok)throw Error('HTTP '+r.status);return await r.json() as PointOrder;}catch{throw new AppError(503,'Resposta Point indisponível. Consulte/reenvie a mesma cobrança, não cobre novamente.');}};
}
function apply(db:Db,r:Row,o:PointOrder){
 check(/^ORD[A-Za-z0-9]+$/.test(o.id)&&(!r.order_id||r.order_id===o.id)&&o.external_reference===r.id,'Order Point divergente');
 check(o.config?.point?.terminal_id===r.terminal,'Terminal Point divergente');
 const p=o.transactions?.payments?.[0];check(p&&o.transactions?.payments?.length===1&&cents(p.amount)===r.amount,'Valor Point divergente');
 let status=o.status;
 if(status==='processed'){
   check(p.status==='processed'&&p.status_detail==='accredited'&&cents(p.paid_amount??p.amount)===r.amount&&p.payment_method?.type===type(r.method)&&p.id,'Pagamento Point não corresponde à venda');
   if(r.method==='credito')check(Number(p.payment_method?.installments??1)===r.installments,'Parcelamento Point divergente: confira a transação');
 }
 if(!['created','at_terminal','action_required','processed','failed','canceled','expired','refunded'].includes(status))status='action_required';
 // Uma resposta atrasada não pode reabrir uma cobrança ou apagar uma confirmação.
 const latest=row(db,r.id)!;
 if(latest.sale_id)return output(latest);
 if(latest.status==='processed'&&(status!=='processed'&&(status!=='refunded'||r.status!=='processed')))return output(latest);
 if(terminalStatus.has(latest.status)&&status!=='processed'&&!terminalStatus.has(status))return output(latest);
 db.prepare('UPDATE checkout_point SET order_id=?,payment_id=?,status=? WHERE id=?').run(o.id,p.id??null,status,r.id);
 return output(row(db,r.id)!);
}
const inflight=new WeakMap<Db,Map<string,Promise<ReturnType<typeof output>>>>();
export async function createPoint(db:Db,userId:string,input:{id:string,amountCents:number,method:Method,installments:number},http?:Http){
 const {id,amountCents,method,installments}=input;
 check(/^[a-f0-9-]{36}$/i.test(id)&&Number.isSafeInteger(amountCents)&&amountCents>0&&amountCents<=100000000&&['credito','debito'].includes(method)&&Number.isInteger(installments)&&installments>=1&&installments<=12&&(method!=='debito'||installments===1),'Pagamento Point inválido');
 const c=pointConfig(db);check(c.enabled,'Point não configurado');
 let r=row(db,id);
 if(r){check(r.user_id===userId&&r.amount===amountCents&&r.method===method&&r.installments===installments&&!r.sale_id,'Cobrança Point já vinculada a outro pagamento');if(r.order_id)return output(r);}
 else {db.prepare("INSERT INTO checkout_point(id,user_id,amount,method,installments,terminal,status,created_at) VALUES(?,?,?,?,?,?,'iniciando',?)").run(id,userId,amountCents,method,installments,c.terminal,Date.now());r=row(db,id)!;}
 let map=inflight.get(db);if(!map){map=new Map();inflight.set(db,map);}const prior=map.get(id);if(prior)return prior;
 const current=r;
 const task=(async()=>{const body={type:'point',external_reference:id,expiration_time:'PT10M',transactions:{payments:[{amount:(amountCents/100).toFixed(2)}]},config:{point:{terminal_id:current.terminal,print_on_terminal:'seller_ticket'},payment_method:{default_type:type(method),...(method==='credito'?{default_installments:installments,installments_cost:'seller'}:{})}}};return apply(db,current,await (http??transport(db))('/v1/orders',{method:'POST',headers:{'X-Idempotency-Key':id},body:JSON.stringify(body)}));})();map.set(id,task);try{return await task;}finally{map.delete(id);}
}
export async function pollPoint(db:Db,userId:string,id:string,http?:Http){
 const r=row(db,id);check(r&&r.user_id===userId,'Cobrança Point não encontrada');
 if(!r.order_id)return createPoint(db,userId,{id,amountCents:r.amount,method:r.method,installments:r.installments},http);
 if(r.sale_id||terminalStatus.has(r.status))return output(r);
 return apply(db,r,await (http??transport(db))('/v1/orders/'+r.order_id,{method:'GET'}));
}
export async function cancelPoint(db:Db,userId:string,id:string,http?:Http){
 const r=row(db,id);check(r&&r.user_id===userId&&r.order_id&&!r.sale_id&&['created','at_terminal'].includes(r.status),'Cobrança não cancelável; consulte o terminal');
 await (http??transport(db))('/v1/orders/'+r.order_id+'/cancel',{method:'POST',headers:{'X-Idempotency-Key':id+'-cancel','x-allow-cancelable-status':'at_terminal'}});
 return pollPoint(db,userId,id,http);
}
export function checkPoint(db:Db,userId:string,id:string,payments:{method:string,amount:number}[]){
 const cards=payments.filter(p=>p.method==='credito'||p.method==='debito'),r=row(db,id);
 if(!r&&!pointEnabled(db))return;
 if(!r&&!cards.length)return;
 if(r&&terminalStatus.has(r.status)&&!cards.length&&r.user_id===userId)return;
 check(r&&r.user_id===userId&&!r.sale_id&&r.status==='processed'&&cards.length===1&&cards[0].method===r.method&&cards[0].amount===r.amount,'Pagamento Point não confirmado ou valor divergente');
}
export function consumePoint(db:Db,id:string,saleId:string){db.prepare("UPDATE checkout_point SET sale_id=? WHERE id=? AND status='processed' AND sale_id IS NULL").run(saleId,id);}
