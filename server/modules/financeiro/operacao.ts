import { randomUUID } from 'node:crypto';
import type { Db } from '../../db.ts';
import { applyFinance } from './repo.ts';
import { createAccount,settle,type CreateInput,type SettleMethod } from '../../../src/features/financeiro/contas.ts';
import { localDate } from '../../../src/features/shared/rules.ts';
import { ruleError } from '../../errors.ts';

export function linkAccount(db:Db,userId:string|null,now:number,requestId:string,p:CreateInput) {
  return applyFinance(db,userId,s=>createAccount(s,{...p,requestId,competence:localDate(now)},{now:new Date(now).toISOString(),id:randomUUID})[0]);
}
export function settleLinked(db:Db,userId:string,now:number,requestId:string,amount:number,method:SettleMethod,settlementId:string){
  return applyFinance(db,userId,s=>{
    const a=s.accounts.find(a=>a.requestId===requestId);
    if(!a)throw ruleError('Conta de origem não vinculada ao financeiro');
    return settle(s,{id:a.id,amount,method,settlementId},{now:new Date(now).toISOString(),id:randomUUID});
  });
}
export const originAccount=(requestId?:string)=>!!requestId&&(/^(fiado|compra):/.test(requestId));
