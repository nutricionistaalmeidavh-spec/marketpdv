import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDb} from '../../server/db.ts';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('P17: confirmações SQLite em disco usam sincronização FULL para resistir a perda de energia',()=>{
 const dir=mkdtempSync(join(tmpdir(),'marketpdv-durability-'));
 try{const db=openDb(join(dir,'store.sqlite'));try{assert.equal(db.prepare('PRAGMA synchronous').get()?.synchronous,2);assert.equal(db.prepare('PRAGMA journal_mode').get()?.journal_mode,'wal');}finally{db.close();}}finally{rmSync(dir,{recursive:true,force:true});}
});
