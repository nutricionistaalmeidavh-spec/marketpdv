import {getSetting,setSetting,type Db} from '../../db.ts';
import {registerCommand} from '../../commands.ts';
import {check} from '../../errors.ts';
export interface CardTermsSnapshot{name:string;creditBps:number;debitBps:number;creditDays:number;debitDays:number}
export const cardTerms=(db:Db)=>getSetting<CardTermsSnapshot|null>(db,'card.terms',null);
registerCommand({action:'card.configure',permission:'settings',parse:(v)=>{
 const d=(v??{}) as Record<string,unknown>;
 check(typeof d.name==='string'&&d.name.trim().length>0&&d.name.length<=80,'Nome da adquirente inválido');
 for(const k of ['creditBps','debitBps','creditDays','debitDays'] as const)check(Number.isInteger(d[k])&&Number(d[k])>=0&&Number(d[k])<=(k.endsWith('Bps')?10000:60),'Taxa ou prazo inválido');
 return {name:d.name.trim(),creditBps:Number(d.creditBps),debitBps:Number(d.debitBps),creditDays:Number(d.creditDays),debitDays:Number(d.debitDays)};
},run:({db},d)=>{setSetting(db,'card.terms',d);return d;},auditDetail:(_d,r)=>r});
export function cardSnapshot(db:Db,commandId:string,p:{method:string;amount:number;installments?:number}){
 if(p.method!=='credito'&&p.method!=='debito')return {fee:null,installments:null,acquirer:null,firstDueDays:null};
 const integrated=db.prepare("SELECT installments FROM checkout_point WHERE id=? AND status='processed'").get(commandId);
 const installments=integrated?Number(integrated.installments):p.installments??1;
 check(!integrated||p.installments===undefined||p.installments===installments,'Parcelamento Point divergente');
 const cfg=cardTerms(db),credit=p.method==='credito';
 const bps=cfg?(credit?cfg.creditBps:cfg.debitBps):null;
 return {fee:bps===null?null:Number((BigInt(p.amount)*BigInt(bps)+5000n)/10000n),installments,acquirer:cfg?.name??null,firstDueDays:cfg?(credit?cfg.creditDays:cfg.debitDays):null};
}
