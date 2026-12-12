import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,openSync,writeFileSync,fsyncSync,closeSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import type {Db} from './db.ts';
const keys=new WeakMap<Db,Buffer>();
const sensitive=new Set(['point','pagamentos','ia','lan']);
const marker='vault.check.v1',prefix='mpdv-vault-v1:';
export const vaultKeyOf=(db:Db)=>keys.get(db);
export const protectedSetting=(name:string)=>sensitive.has(name)||name===marker;
export function useVault(db:Db,key?:Buffer){
 if(key){if(key.length!==32)throw Error('Chave local inválida');keys.set(db,Buffer.from(key));}
}
export function encryptSetting(db:Db,name:string,plain:string):string{
 const key=keys.get(db);if(!key||!protectedSetting(name))return plain;
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(Buffer.from('MarketPDV/settings/'+name));
 return prefix+Buffer.concat([iv,cipher.update(plain,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
}
export function decryptSetting(db:Db,name:string,value:string):string{
 if(!value.startsWith(prefix))return value;
 const key=keys.get(db);if(!key)throw Error('Chave local necessária para abrir as credenciais');
 try{
  const buf=Buffer.from(value.slice(prefix.length),'base64');if(buf.length<28)throw Error('Formato inválido');
  const decipher=createDecipheriv('aes-256-gcm',key,buf.subarray(0,12));decipher.setAAD(Buffer.from('MarketPDV/settings/'+name));decipher.setAuthTag(buf.subarray(-16));
  return Buffer.concat([decipher.update(buf.subarray(12,-16)),decipher.final()]).toString('utf8');
 }catch{throw Error('Chave local incorreta ou credenciais adulteradas');}
}
export function validateVault(db:Db){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'").get())return;
 for(const row of db.prepare("SELECT key,value FROM settings WHERE value LIKE 'mpdv-vault-v1:%'").all())decryptSetting(db,String(row.key),String(row.value));
}
export function migrateVault(db:Db):boolean{
 if(!keys.has(db))return false;
 let changed=false;
 const write=db.prepare('UPDATE settings SET value=? WHERE key=?');
 for(const row of db.prepare('SELECT key,value FROM settings').all()){
  const name=String(row.key),value=String(row.value);
  if(protectedSetting(name)&&!value.startsWith(prefix)){write.run(encryptSetting(db,name,value),name);changed=true;}
 }
 if(!db.prepare('SELECT 1 FROM settings WHERE key=?').get(marker)){db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(marker,encryptSetting(db,marker,JSON.stringify('MarketPDV')));changed=true;}
 return changed;
}
export function readVaultKey(path:string):Buffer{
 const stat=lstatSync(path);if(!stat.isFile()||stat.size!==32)throw Error('Arquivo de chave local inválido');
 return readFileSync(path);
}
export function loadOrCreateVaultKey(path:string,dbPath:string):Buffer{
 if(existsSync(path))return readVaultKey(path);
 if(existsSync(dbPath)){
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'").get()&&db.prepare("SELECT 1 FROM settings WHERE value LIKE 'mpdv-vault-v1:%' LIMIT 1").get())throw Error('Chave local ausente. Restaure a chave original; não será gerada outra.');}finally{db.close();}
 }
 const key=randomBytes(32),fd=openSync(path,'wx',0o600);
 try{writeFileSync(fd,key);fsyncSync(fd);}finally{closeSync(fd);}
 return key;
}
export function backupKeyPassword(key?:Buffer):string{
 if(!key||key.length!==32)throw Error('Chave local necessária para abrir o backup');
 return createHmac('sha256',key).update('MarketPDV/backup/v1').digest('hex');
}
