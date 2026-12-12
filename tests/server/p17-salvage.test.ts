import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDb} from '../../server/db.ts';
import {salvageDatabase} from '../../server/salvage.ts';
test('recuperação trabalha em cópia e mantém original, mesmo com erro do utilitário',()=>{
 const dir=mkdtempSync(join(tmpdir(),'mpdv-salvage-')),source=join(dir,'original.db'),destination=join(dir,'candidate.db');
 try{
 const db=openDb(source);db.close();const original=readFileSync(source);
 const recovered=salvageDatabase({source,destination,runner:({copy,candidate})=>{assert.notEqual(copy,source);copyFileSync(copy,candidate);}});
 assert.equal(recovered.integrity,true);assert.deepEqual(readFileSync(source),original);
 assert.throws(()=>salvageDatabase({source,destination,runner:()=>{}}),/existe/);
 const failed=join(dir,'failed.db');
 assert.throws(()=>salvageDatabase({source,destination:failed,runner:({candidate})=>{writeFileSync(candidate,'dados incompletos');throw Error('simulação');}}),/simulação/);
 assert.equal(existsSync(failed),false);assert.deepEqual(readFileSync(source),original);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
