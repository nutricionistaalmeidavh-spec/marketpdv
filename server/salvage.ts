import {spawnSync} from 'node:child_process';
import {copyFileSync,existsSync,lstatSync,mkdtempSync,rmSync,openSync,closeSync,constants,chmodSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {migrationChecksum} from './db.ts';
import {MIGRATIONS} from './migrations/index.ts';
type RunInput={copy:string;candidate:string;work:string;sqlite:string};
function runRecovery({copy,candidate,work,sqlite}:RunInput){
 const sql=join(work,'salvage.sql'),out=openSync(sql,'wx',0o600);
 try{const r=spawnSync(sqlite,['-batch','-readonly',copy,'.recover --ignore-freelist'],{stdio:['ignore',out,'pipe'],timeout:300000,maxBuffer:1024*1024,windowsHide:true});
 if(r.error||r.status!==0)throw Error('SQLite CLI não conseguiu recuperar a cópia: '+(r.error?.message??String(r.stderr).slice(0,400)));
 }finally{closeSync(out);}
 const input=openSync(sql,'r');
 try{const r=spawnSync(sqlite,['-batch','-bail','-safe',candidate],{stdio:[input,'ignore','pipe'],timeout:300000,maxBuffer:1024*1024,windowsHide:true});
 if(r.error||r.status!==0)throw Error('Importação isolada do SQL recuperado falhou: '+(r.error?.message??String(r.stderr).slice(0,400)));
 }finally{closeSync(input);}
}
export function salvageDatabase(opts:{source:string;destination:string;sqlite?:string;runner?:(input:RunInput)=>void}){
 const source=resolve(opts.source),destination=resolve(opts.destination);
 if(!lstatSync(source).isFile())throw Error('Origem precisa ser um arquivo regular');
 if(['','-wal','-shm'].some(x=>existsSync(destination+x)))throw Error('Destino já existe; escolha um novo arquivo');
 const work=mkdtempSync(join(dirname(destination),'.marketpdv-salvage-'));
 try{
 const copy=join(work,'source.db'),candidate=join(work,'candidate.db');
 copyFileSync(source,copy,constants.COPYFILE_EXCL);chmodSync(copy,0o600);
 if(existsSync(source+'-wal')){if(!lstatSync(source+'-wal').isFile())throw Error('WAL inválido');copyFileSync(source+'-wal',copy+'-wal',constants.COPYFILE_EXCL);}
 // O operador deve encerrar o servidor antes da cópia. Nunca abre a origem para escrita.
 (opts.runner??runRecovery)({copy,candidate,work,sqlite:opts.sqlite??'sqlite3'});
 const db=new DatabaseSync(candidate,{readOnly:true});
 let report:{integrity:boolean;foreignKeyErrors:number;migrationsMatch:boolean;tables:string[]};
 try{
 db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
 const checks=db.prepare('PRAGMA integrity_check').all();
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r=>String(r.name));
 const migrationsMatch=tables.includes('schema_migrations')&&(()=>{const rows=db.prepare('SELECT version,checksum FROM schema_migrations').all();return rows.length>0&&rows.every(r=>MIGRATIONS.some(m=>m.version===r.version&&migrationChecksum(m)===r.checksum));})();
 report={integrity:checks.length===1&&Object.values(checks[0])[0]==='ok',foreignKeyErrors:db.prepare('PRAGMA foreign_key_check').all().length,migrationsMatch,tables};
 }finally{db.close();}
 // Exportação de candidato, não promoção ao banco de produção. A cópia não contém WAL ativo.
 copyFileSync(candidate,destination,constants.COPYFILE_EXCL);chmodSync(destination,0o600);
 return {...report,destination,requiresManualReview:true};
 }finally{rmSync(work,{recursive:true,force:true});}
}
