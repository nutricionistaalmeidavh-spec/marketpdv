import {createCipheriv,createDecipheriv,randomBytes,scryptSync} from 'node:crypto';
import {openSync,closeSync,readSync,writeSync,fstatSync,rmSync,fsyncSync} from 'node:fs';
import {AppError} from './errors.ts';
const MAGIC=Buffer.from('MPDVBK01');
const HEADER=36,TAG=16,CHUNK=1024*1024;
export function backupPassword(value:unknown):string{
 if(typeof value!=='string'||value.length<12||value.length>256)throw new AppError(400,'Informe uma senha de backup de 12 a 256 caracteres');
 return value;
}
const key=(password:string,salt:Buffer)=>scryptSync(password,salt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024});
function write(fd:number,buf:Buffer){let pos=0;while(pos<buf.length){const n=writeSync(fd,buf,pos,buf.length-pos);if(n<=0)throw Error('Falha na gravação');pos+=n;}}
export function encryptBackup(source:string,dest:string,password:unknown){
 const pass=backupPassword(password),salt=randomBytes(16),iv=randomBytes(12),header=Buffer.concat([MAGIC,salt,iv]);
 const cipher=createCipheriv('aes-256-gcm',key(pass,salt),iv);cipher.setAAD(header);
 const fd=openSync(source,'r');let out:number|undefined;let complete=false;
 try{out=openSync(dest,'wx',0o600);write(out,header);const buf=Buffer.alloc(CHUNK);let n:number;while((n=readSync(fd,buf,0,buf.length,null))>0)write(out,cipher.update(buf.subarray(0,n)));write(out,cipher.final());write(out,cipher.getAuthTag());fsyncSync(out);complete=true;}
 finally{closeSync(fd);if(out!==undefined){closeSync(out);if(!complete)rmSync(dest,{force:true});}}
}
export function decryptBackup(source:string,dest:string,password:unknown){
 const pass=backupPassword(password),fd=openSync(source,'r');let out:number|undefined;let complete=false;
 try{
  const size=fstatSync(fd).size,header=Buffer.alloc(HEADER),tag=Buffer.alloc(TAG);
  if(size<HEADER+TAG||readSync(fd,header,0,HEADER,0)!==HEADER||!header.subarray(0,8).equals(MAGIC)||readSync(fd,tag,0,TAG,size-TAG)!==TAG)throw new AppError(400,'Formato de backup protegido inválido');
  const decipher=createDecipheriv('aes-256-gcm',key(pass,header.subarray(8,24)),header.subarray(24,36));decipher.setAAD(header);decipher.setAuthTag(tag);
  out=openSync(dest,'wx',0o600);const buf=Buffer.alloc(CHUNK);let pos=HEADER;
  while(pos<size-TAG){const n=readSync(fd,buf,0,Math.min(buf.length,size-TAG-pos),pos);if(n<=0)throw Error('Leitura interrompida');pos+=n;write(out,decipher.update(buf.subarray(0,n)));}
  try{write(out,decipher.final());}catch{throw new AppError(400,'Senha incorreta ou backup protegido adulterado');}
  fsyncSync(out);complete=true;
 }finally{closeSync(fd);if(out!==undefined){closeSync(out);if(!complete)rmSync(dest,{force:true});}}
}
