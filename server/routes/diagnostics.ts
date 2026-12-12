import {checkFinancialIntegrity} from '../modules/financeiro/integrity.ts';
import {checkIntegrity,schemaVersion,type Db} from '../db.ts';
import {registerRoute} from '../routes.ts';
/** Resumo exclusivamente agregado: não exporta credenciais, caminhos, identificadores ou dados de clientes. */
export function diagnostics(db:Db){
 let integrity=true;
 try{checkIntegrity(db);}catch{integrity=false;}
 const count=(sql:string)=>Number(db.prepare(sql).get()?.n??0);
 return {format:1,at:new Date().toISOString(),database:{schema:schemaVersion(db),integrity,journal:String(db.prepare('PRAGMA journal_mode').get()?.journal_mode),synchronous:Number(db.prepare('PRAGMA synchronous').get()?.synchronous)},
 operations:{...checkFinancialIntegrity(db),openShifts:count('SELECT COUNT(*) n FROM cash_shifts WHERE closed_at IS NULL'),pixUnresolved:count("SELECT COUNT(*) n FROM checkout_pix WHERE sale_id IS NULL AND status NOT IN ('cancelado')"),pointUnresolved:count("SELECT COUNT(*) n FROM checkout_point WHERE sale_id IS NULL AND status NOT IN ('failed','canceled','expired','refunded')"),printPending:count("SELECT COUNT(*) n FROM print_jobs WHERE status IN ('pendente','enviando')"),printUncertain:count("SELECT COUNT(*) n FROM print_jobs WHERE status='incerto'"),pairedDevices:count('SELECT COUNT(*) n FROM devices WHERE revoked_at IS NULL'),printers:count('SELECT COUNT(*) n FROM printers')}};
}
registerRoute({method:'GET',path:'/api/diagnostico',permission:'settings',handler:({db})=>diagnostics(db)});
