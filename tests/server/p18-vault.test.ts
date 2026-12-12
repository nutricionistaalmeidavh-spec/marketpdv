import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {openDb,getSetting,setSetting} from '../../server/db.ts';
import {autoBackup,inspectBackup,restoreBackup,createBackup} from '../../server/backup.ts';

test('credenciais legadas são migradas e não ficam em texto claro nas configurações novas',()=>{
 const dir=mkdtempSync(join(tmpdir(),'mpdv-vault-')),path=join(dir,'store.db'),key=randomBytes(32);
 try{
 let db=openDb(path);setSetting(db,'point',{token:'token-teste-privado',enabled:true});db.close();
 db=openDb(path,{vaultKey:key});
 try{
 assert.equal(getSetting<{token:string}>(db,'point',{token:''}).token,'token-teste-privado');
 assert.doesNotMatch(String(db.prepare("SELECT value FROM settings WHERE key='point'").get()?.value),/token-teste-privado/);
 setSetting(db,'ia',{apiKey:'outra-chave-privada'});
 assert.doesNotMatch(String(db.prepare("SELECT value FROM settings WHERE key='ia'").get()?.value),/outra-chave-privada/);
 }finally{db.close();}
 assert.throws(()=>openDb(path,{vaultKey:randomBytes(32)}),/chave/i);
 assert.throws(()=>openDb(path),/chave/i);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('backup automático e pré-restauração protegidos pela chave local; senha manual preservada',()=>{
 const dir=mkdtempSync(join(tmpdir(),'mpdv-vault-bkp-')),path=join(dir,'store.db'),key=randomBytes(32);
 let db=openDb(path,{vaultKey:key});
 try{
 setSetting(db,'point',{token:'token-privado',enabled:true});
 const m=autoBackup(db,dir,Date.UTC(2026,11,12,12)).created!;
 assert.equal(m.protection,'local');assert.equal(existsSync(join(dir,m.name+'.sqlite')),false);
 assert.notEqual(readFileSync(join(dir,m.name+'.sqlite.enc')).subarray(0,15).toString(),'SQLite format 3');
 assert.throws(()=>inspectBackup(dir,m.name),/chave/i);
 assert.equal(inspectBackup(dir,m.name,undefined,key).manifest.name,m.name);
 const manual=createBackup(db,dir,'manual',Date.UTC(2026,11,12,13),'senha-manual-longa');
 assert.equal(manual.protection,'password');
 const restored=restoreBackup({db,dbPath:path,dir,name:m.name,now:Date.UTC(2026,11,12,14)});db=restored.db;
 assert.equal(restored.previous.protection,'local');assert.equal(getSetting<{token:string}>(db,'point',{token:''}).token,'token-privado');
 }finally{if(db.isOpen)db.close();rmSync(dir,{recursive:true,force:true});}
});
