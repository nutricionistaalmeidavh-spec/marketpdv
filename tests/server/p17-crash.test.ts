import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {openDb} from '../../server/db.ts';
test('encerramento abrupto de processo preserva commit e desfaz transação incompleta',()=>{
 const dir=mkdtempSync(join(tmpdir(),'marketpdv-crash-')),path=join(dir,'store.db');
 try{
 const db=openDb(path);db.close();
 const script=`import {openDb} from ${JSON.stringify(new URL('../../server/db.ts',import.meta.url).href)};const db=openDb(process.argv[1]);db.prepare("INSERT INTO counters(key,value) VALUES('committed',1)").run();db.exec('BEGIN IMMEDIATE');db.prepare("INSERT INTO counters(key,value) VALUES('uncommitted',2)").run();process.exit(7);`;
 const child=spawnSync(process.execPath,['--disable-warning=ExperimentalWarning','--input-type=module','-e',script,path],{cwd:resolve('.'),encoding:'utf8',timeout:20000});
 assert.equal(child.status,7,child.stderr);
 const recovered=openDb(path);try{assert.equal(recovered.prepare("SELECT value FROM counters WHERE key='committed'").get()?.value,1);assert.equal(recovered.prepare("SELECT value FROM counters WHERE key='uncommitted'").get(),undefined);}finally{recovered.close();}
 }finally{rmSync(dir,{recursive:true,force:true});}
});
