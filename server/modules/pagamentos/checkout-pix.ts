import type {Db} from '../../db.ts';
import {check,AppError} from '../../errors.ts';
import {buildDynamicPix,parseBrCode,type PixConfig} from './pix.ts';
import {createBcbPixGateway,mtlsHttp,txidForSale,type PixGateway} from './pix-dinamico.ts';
import {getSetting} from '../../db.ts';
type Row={id:string,user_id:string,amount:number,txid:string,status:string,payload:string|null,created_at:number,expires_at:number,end_to_end:string|null,sale_id:string|null};
type Config={pix:PixConfig|null,pixDinamico:{enabled:boolean,baseUrl:string,clientId:string,clientSecret:string,cert:string,key:string,ca?:string}|null};
const config=(db:Db)=>getSetting<Config>(db,'pagamentos',{pix:null,pixDinamico:null});
export const dynamicEnabled=(db:Db)=>config(db).pixDinamico?.enabled===true;
const row=(db:Db,id:string)=>db.prepare('SELECT * FROM checkout_pix WHERE id=?').get(id) as Row|undefined;
const publicRow=(r:Row)=>({mode:'dinamico' as const,saleId:r.id,amountCents:r.amount,payload:r.payload??'',status:r.status,expiresAt:r.expires_at});
function gateway(db:Db){const c=config(db).pixDinamico;check(c?.enabled,'Pix dinâmico não configurado');return createBcbPixGateway({http:mtlsHttp(c.baseUrl,{cert:c.cert,key:c.key,ca:c.ca}),clientId:c.clientId,clientSecret:c.clientSecret});}
const busy=new WeakMap<Db,Map<string,Promise<ReturnType<typeof publicRow>>>>();
export async function createCheckoutPix(db:Db,userId:string,id:string,amount:number,gatewayOverride?:PixGateway){
 check(/^[a-f0-9-]{36}$/i.test(id)&&Number.isSafeInteger(amount)&&amount>0&&amount<=100000000,'Cobrança inválida');
 const c=config(db);check(c.pix&&c.pixDinamico?.enabled,'Pix dinâmico não configurado');
 let r=row(db,id);
 if(r){check(r.user_id===userId&&r.amount===amount,'Cobrança vinculada a outro valor ou operador');check(!r.sale_id,'Cobrança já utilizada');if(r.status!=='iniciando')return publicRow(r);}
 else{const now=Date.now();db.prepare("INSERT INTO checkout_pix(id,user_id,amount,txid,status,created_at,expires_at) VALUES(?,?,?,?,'iniciando',?,?)").run(id,userId,amount,txidForSale(id),now,now+600000);r=row(db,id)!;}
 let map=busy.get(db);if(!map){map=new Map();busy.set(db,map);}const inFlight=map.get(id);if(inFlight)return inFlight;
 const current=r;const task=(async()=>{
  try{const g=await (gatewayOverride??gateway(db)).create({txid:current.txid,amountCents:amount,expiresInSec:600,key:c.pix!.key});
   check(g.txid===current.txid,'Identificador do PSP divergente');
   const payload=g.pixCopiaECola??buildDynamicPix(g.location,c.pix!.name,c.pix!.city);parseBrCode(payload);
   const paid=g.status==='CONCLUIDA';if(paid)check(g.paidCents===amount&&g.endToEndId,'Valor recebido divergente');
   db.prepare('UPDATE checkout_pix SET payload=?,status=?,end_to_end=? WHERE id=?').run(payload,paid?'pago':g.status==='ATIVA'?'pendente':'cancelado',paid?g.endToEndId!:null,id);
   return publicRow(row(db,id)!);
  }catch(e){throw new AppError(503,'Cobrança não confirmada pelo PSP. Tente consultar/repetir o mesmo identificador; não gere outro Pix. '+(e instanceof AppError?e.message:''));}
 })();map.set(id,task);try{return await task;}finally{map.delete(id);}
}
export async function pollCheckoutPix(db:Db,userId:string,id:string,gatewayOverride?:PixGateway){
 const r=row(db,id);check(r&&r.user_id===userId,'Cobrança não encontrada');
 if(r.status==='pago'||r.status==='cancelado')return publicRow(r);
 if(r.status==='iniciando')return createCheckoutPix(db,userId,id,r.amount,gatewayOverride);
 try{const g=await (gatewayOverride??gateway(db)).get(r.txid);check(g.txid===r.txid,'Identificador divergente');
 const latest=row(db,id)!;
 if(latest.status==='pago'||latest.sale_id)return publicRow(latest);
 if(latest.status==='cancelado'&&g.status!=='CONCLUIDA')return publicRow(latest);
 if(g.status==='CONCLUIDA'){check(g.paidCents===r.amount&&g.endToEndId,'Valor recebido divergente');db.prepare("UPDATE checkout_pix SET status='pago',end_to_end=? WHERE id=?").run(g.endToEndId,id);}
 else if(g.status.startsWith('REMOVIDA'))db.prepare("UPDATE checkout_pix SET status='cancelado' WHERE id=?").run(id);
 else if(Date.now()>r.expires_at)db.prepare("UPDATE checkout_pix SET status='expirado' WHERE id=?").run(id);
 return publicRow(row(db,id)!);
 }catch{throw new AppError(503,'Não foi possível confirmar o Pix. Consulte novamente, sem cobrar outra vez.');}
}
export function checkCheckoutPix(db:Db,userId:string,id:string,amount:number){
 const r=row(db,id);
 if(!r&&!dynamicEnabled(db))return;
 if(!r&&!amount)return;
 if(r?.status==='cancelado'&&!amount&&r.user_id===userId)return;
 check(r&&r.user_id===userId&&r.amount===amount&&r.status==='pago'&&!r.sale_id,'Pix dinâmico ainda não confirmado ou valor divergente');
}
export function consumeCheckoutPix(db:Db,id:string,saleId:string){db.prepare("UPDATE checkout_pix SET sale_id=? WHERE id=? AND status='pago' AND sale_id IS NULL").run(saleId,id);}
