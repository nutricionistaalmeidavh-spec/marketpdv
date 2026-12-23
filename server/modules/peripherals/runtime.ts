import {randomUUID} from 'node:crypto';
import type {Db} from '../../db.ts';
import {enqueue,queueWorker,type PrintJob,type PrintQueue} from './queue.ts';
import {transmit,type PrinterProfile} from './transport.ts';
import {receiptBytes,receiptText,DEFAULT_DRAWER,type ReceiptData} from '../../../src/features/peripherals/escpos.ts';
export function printers(db:Db):PrinterProfile[]{return db.prepare('SELECT data FROM printers ORDER BY id').all().map(r=>JSON.parse(String(r.data)));}
export function queue(db:Db):PrintQueue{return {jobs:db.prepare("SELECT data FROM print_jobs WHERE status IN ('pendente','enviando','incerto') ORDER BY created_at").all().map(r=>JSON.parse(String(r.data)) as PrintJob)};}
export function saveQueue(db:Db,q:PrintQueue){const st=db.prepare('INSERT INTO print_jobs(id,key,printer_id,data,status,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,status=excluded.status');for(const j of q.jobs)st.run(j.id,j.key,j.printerId,JSON.stringify(j),j.status,j.createdAt);}
export function enqueueReceipt(db:Db,saleId:string,receipt:ReceiptData,now:number,copyKey?:string){
 const p=printers(db).find(p=>p.active);if(!p)return null;
 const key=copyKey?'copy:'+copyKey:'sale:'+saleId;
 const old=db.prepare('SELECT data FROM print_jobs WHERE key=?').get(key);if(old)return JSON.parse(String(old.data)) as PrintJob;
 const result=enqueue(queue(db),p,{id:randomUUID(),key,bytes:receiptBytes(receiptText(receipt,p.paper)),drawer:!copyKey&&p.drawer&&receipt.payments.some(p=>p.label==='dinheiro'&&p.amount>0)?DEFAULT_DRAWER:null},now);
 saveQueue(db,result.queue);return result.job;
}
/** Bytes já prontos (nota fiscal). A chave evita imprimir duas vezes no mesmo clique. */
export function enqueueBytes(db:Db,key:string,build:(p:PrinterProfile)=>Uint8Array,now:number){
 const p=printers(db).find(p=>p.active);if(!p)return null;
 if(db.prepare('SELECT 1 FROM print_jobs WHERE key=?').get(key))return key;
 saveQueue(db,enqueue(queue(db),p,{id:randomUUID(),key,bytes:build(p),drawer:null},now).queue);return key;
}
export function makePrintWorker(db:Db){return queueWorker({read:()=>queue(db),write:q=>saveQueue(db,q)},id=>printers(db).find(p=>p.id===id&&p.active),transmit);}
