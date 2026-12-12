import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDb} from '../../server/db.ts';
import {makeUser} from './helpers.ts';
import {createBackup,inspectBackup,restoreBackup, recoverToNewDatabase} from '../../server/backup.ts';

test('backup protegido não contém SQLite legível, exige senha e preserva base em caso de erro',()=>{
 const dir=mkdtempSync(join(tmpdir(),'marketpdv-protected-'));
 let db=openDb(join(dir,'store.db'));
 try{
  makeUser(db,'admin','admin');
  const password='senha-de-backup-longa-2026';
  const m=createBackup(db,dir,'manual',Date.UTC(2026,11,12),password);
  assert.equal(m.encrypted,true);
  assert.equal(existsSync(join(dir,m.name+'.sqlite')),false);
  const enc=join(dir,m.name+'.sqlite.enc');
  assert.notEqual(readFileSync(enc).subarray(0,15).toString(),'SQLite format 3');
  assert.throws(()=>inspectBackup(dir,m.name),/senha/i);
  assert.throws(()=>inspectBackup(dir,m.name,'senha-incorreta-2026'),/senha/i);
  assert.equal(inspectBackup(dir,m.name,password).users,1);
  makeUser(db,'other','cashier');
  assert.throws(()=>restoreBackup({db,dbPath:join(dir,'store.db'),dir,name:m.name,password:'senha-incorreta-2026'}),/senha/i);
  assert.equal(db.isOpen,true);
  const restored=restoreBackup({db,dbPath:join(dir,'store.db'),dir,name:m.name,password});db=restored.db;
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get()?.n,1);
  const data=readFileSync(enc);data[data.length-1]^=1;writeFileSync(enc,data);
  assert.throws(()=>inspectBackup(dir,m.name,password),/Checksum/);
 }finally{if(db.isOpen)db.close();rmSync(dir,{recursive:true,force:true});}
});

test('recuperação offline cria banco separado sem modificar arquivo corrompido',()=>{
 const dir=mkdtempSync(join(tmpdir(),'marketpdv-recovery-'));
 try{
  const source=join(dir,'store.db'),recovered=join(dir,'recovered.db');
  const db=openDb(source);makeUser(db,'admin','admin');
  const m=createBackup(db,dir,'manual');db.close();
  const corrupt=Buffer.from('banco danificado');writeFileSync(source,corrupt);
  recoverToNewDatabase({dir,name:m.name,destination:recovered});
  assert.deepEqual(readFileSync(source),corrupt);
  const copy=openDb(recovered);try{assert.equal(copy.prepare('SELECT COUNT(*) n FROM users').get()?.n,1);}finally{copy.close();}
  assert.throws(()=>recoverToNewDatabase({dir,name:m.name,destination:source}),/existe/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
