// Backup e restauração. Portado de POSPDV server/backup.js e server/auto-backup.js, agora com a
// cópia nativa do SQLite (VACUUM INTO) como formato único, checksum SHA-256 num manifesto ao lado.
//
//   backups/MarketPDV-2026-12-11T22-30-00-000Z-manual.sqlite
//   backups/MarketPDV-2026-12-11T22-30-00-000Z-manual.json   { format, sha256, size, schemaVersion, ... }
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, openSync, readSync, closeSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkIntegrity, getSetting, schemaVersion, openDb, type Db } from './db.ts';
import { MIGRATIONS } from './migrations/index.ts';
import { AppError } from './errors.ts';
import {vaultKeyOf,backupKeyPassword} from './vault.ts';
import {backupPassword,encryptBackup,decryptBackup} from './backup-crypto.ts';

export const BACKUP_KINDS = ['manual', 'auto', 'pre-update', 'pre-restore'] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];
export const BACKUP_LIMIT = 1024 * 1024 * 1024; // 1 GB
const NAME = /^MarketPDV-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-(manual|auto|pre-update|pre-restore)$/;

export interface BackupManifest {
  format: 'MARKETPDV_BACKUP';
  version: 1;
  name: string;
  kind: BackupKind;
  createdAt: number;
  size: number;
  sha256: string;
  schemaVersion: number;
  encrypted?: boolean;
  protection?: 'local'|'password';
}

export interface BackupPreview {
  manifest: BackupManifest;
  schemaVersion: number;
  users: number;
  sales: number;
  lastSaleNumber: number;
  lastSaleAt: number | null;
}

export const backupDirOf = (dataDir: string) => join(dataDir, 'backups');

const sha256File=(path:string)=>{const fd=openSync(path,'r'),hash=createHash('sha256'),buffer=Buffer.alloc(1024*1024);try{let n:number;while((n=readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,n));return hash.digest('hex');}finally{closeSync(fd);}};

function checkName(name: unknown): string {
  if (typeof name !== 'string' || !NAME.test(name)) throw new AppError(400, 'Backup inválido');
  return name;
}

/** Cópia consistente do banco aberto, conferida antes de ganhar o nome final. */
export function createBackup(db: Db, dir: string, kind: BackupKind, now = Date.now(), password?: unknown): BackupManifest {
  const localKey=vaultKeyOf(db);
  const protection=password!==undefined?'password':kind!=='manual'&&localKey?'local':undefined;
  const protectedBackup=!!protection;
  if(protection==='local')password=backupKeyPassword(localKey);
  if(protectedBackup)backupPassword(password);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `MarketPDV-${new Date(now).toISOString().replace(/[:.]/g, '-')}-${kind}`;
  const file = join(dir, name + (protectedBackup?'.sqlite.enc':'.sqlite'));
  if (existsSync(join(dir,name+'.sqlite'))||existsSync(join(dir,name+'.sqlite.enc'))||existsSync(join(dir,name+'.json'))) throw new AppError(409, 'Já existe um backup com este horário; tente de novo');
  const tmp = file + '.' + randomUUID() + '.tmp';
  const encryptedTmp=tmp+'.enc';
  try {
    checkIntegrity(db);
    db.prepare('VACUUM INTO ?').run(tmp);
    const copy = new DatabaseSync(tmp, { readOnly: true });
    let version: number;
    try {
      checkIntegrity(copy);
      version = schemaVersion(copy);
    } finally {
      copy.close();
    }
    chmodSync(tmp, 0o600);
    if(protectedBackup)encryptBackup(tmp,encryptedTmp,password);
    const payload=protectedBackup?encryptedTmp:tmp;
    const manifest: BackupManifest = {
      format: 'MARKETPDV_BACKUP',
      version: 1,
      name,
      kind,
      createdAt: now,
      size: lstatSync(payload).size,
      sha256: sha256File(payload),
      ...(protectedBackup?{encrypted:true,protection}:{}),
      schemaVersion: version,
    };
    renameSync(payload, file);
    writeFileSync(join(dir, name + '.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    return manifest;
  } finally {
    rmSync(tmp, { force: true });
    rmSync(encryptedTmp,{force:true});
  }
}

export function listBackups(dir: string): BackupManifest[] {
  if (!existsSync(dir)) return [];
  const out: BackupManifest[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json') || !NAME.test(basename(f, '.json'))) continue;
    try {
      const m = JSON.parse(readFileSync(join(dir, f), 'utf8')) as BackupManifest;
      if (m.format === 'MARKETPDV_BACKUP' && m.name === basename(f, '.json')) out.push(m);
    } catch {
      /* manifesto ilegível: fica fora da lista, o arquivo não é apagado */
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** Confere checksum, integridade e versão, e mostra o que o backup contém. Não altera nada. */
function validatedPayload(dir:string,rawName:unknown){
 const name=checkName(rawName);
 const manifest=listBackups(dir).find(m=>m.name===name);
 if(!manifest)throw new AppError(404,'Backup não encontrado');
 const file=join(dir,name+(manifest.encrypted?'.sqlite.enc':'.sqlite'));
 if(!existsSync(file))throw new AppError(404,'Backup não encontrado');
 const st=lstatSync(file);
 if(!st.isFile()||st.size>BACKUP_LIMIT+52)throw new AppError(400,'Arquivo de backup inválido');
 if(st.size!==manifest.size||sha256File(file)!==manifest.sha256)throw new AppError(400,'Checksum não confere: o arquivo de backup foi alterado ou está corrompido');
 return {manifest,file};
}
function withPayload<T>(dir:string,rawName:unknown,password:unknown,fn:(file:string,manifest:BackupManifest)=>T,localKey?:Buffer):T{
 const {manifest,file}=validatedPayload(dir,rawName);
 if(!manifest.encrypted)return fn(file,manifest);
 const temp=join(dir,'.decrypt-'+randomUUID()+'.tmp');
 try{decryptBackup(file,temp,manifest.protection==='local'?backupKeyPassword(localKey):password);return fn(temp,manifest);}finally{rmSync(temp,{force:true});}
}
export function inspectBackup(dir:string,rawName:unknown,password?:unknown,localKey?:Buffer):BackupPreview{
 return withPayload(dir,rawName,password,inspectPayload,localKey);
}
function inspectPayload(file:string,manifest:BackupManifest):BackupPreview{
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    checkIntegrity(db);
    const version = schemaVersion(db);
    const latest = Math.max(...MIGRATIONS.map((m) => m.version));
    if (version > latest) throw new AppError(400, 'Backup feito por uma versão mais nova do MarketPDV; atualize o programa');
    const count = (sql: string) => (db.prepare(sql).get() as { n: number } | undefined)?.n ?? 0;
    const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
    if (!has('users')) throw new AppError(400, 'O arquivo não é um backup do MarketPDV');
    const last = has('sales')
      ? (db.prepare('SELECT number, created_at FROM sales ORDER BY number DESC LIMIT 1').get() as { number: number; created_at: number } | undefined)
      : undefined;
    return {
      manifest,
      schemaVersion: version,
      users: count('SELECT COUNT(*) n FROM users'),
      sales: has('sales') ? count('SELECT COUNT(*) n FROM sales') : 0,
      lastSaleNumber: last?.number ?? 0,
      lastSaleAt: last?.created_at ?? null,
    };
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(400, 'O arquivo não é um banco SQLite válido');
  } finally {
    db.close();
  }
}

/**
 * Restaura: confere o backup, guarda uma cópia da base atual (pre-restore), fecha o banco,
 * troca o arquivo e reabre (aplicando migrations se o backup for de versão anterior).
 * Devolve o banco novo; o chamador passa a usá-lo no lugar do antigo.
 */
export function restoreBackup(opts: { db: Db; dbPath: string; dir: string; name: unknown; now?: number; password?:unknown }): {
  db: Db;
  previous: BackupManifest;
  preview: BackupPreview;
} {
  const localKey=vaultKeyOf(opts.db);
  const preview = inspectBackup(opts.dir, opts.name,opts.password,localKey);
  const previous = createBackup(opts.db, opts.dir, 'pre-restore', opts.now);
  const tmp = opts.dbPath + '.' + randomUUID() + '.restore';
  try{withPayload(opts.dir,opts.name,opts.password,(source)=>copyFileSync(source,tmp),localKey);chmodSync(tmp,0o600);}catch(e){rmSync(tmp,{force:true});throw e;}
  opts.db.close();
  try {
    for (const ext of ['-wal', '-shm']) rmSync(opts.dbPath + ext, { force: true });
    renameSync(tmp, opts.dbPath);
    const db = openDb(opts.dbPath,{vaultKey:localKey});
    try{db.exec('DELETE FROM sessions');return { db, previous, preview };}catch(e){db.close();throw e;}
  } catch (e) {
    rmSync(tmp, { force: true });
    // Algo deu errado depois de fechar: volta a base anterior a partir da cópia pre-restore.
    for(const ext of ['-wal','-shm'])rmSync(opts.dbPath+ext,{force:true});
    withPayload(opts.dir,previous.name,undefined,source=>copyFileSync(source,opts.dbPath),localKey);
    throw e;
  }
}

export const retentionOf = (db: Db) => {
  const n = getSetting<number>(db, 'backup.retention', 14);
  return Number.isInteger(n) && n >= 7 && n <= 90 ? n : 14;
};

/** Um backup automático por dia (horário local da máquina) e limpeza dos automáticos antigos. */
export function autoBackup(db: Db, dir: string, now = Date.now()): { created: BackupManifest | null; removed: string[] } {
  if (getSetting<boolean>(db, 'backup.auto', true) === false) return { created: null, removed: [] };
  const day = (t: number) => new Date(t).toLocaleDateString('sv-SE');
  const autos = listBackups(dir).filter((m) => m.kind === 'auto');
  const created = autos.some((m) => day(m.createdAt) === day(now)) ? null : createBackup(db, dir, 'auto', now);
  const keep = retentionOf(db);
  const removed: string[] = [];
  for (const m of listBackups(dir).filter((x) => x.kind === 'auto').slice(keep)) {
    rmSync(join(dir, m.name + (m.encrypted?'.sqlite.enc':'.sqlite')), { force: true });
    rmSync(join(dir, m.name + '.json'), { force: true });
    removed.push(m.name);
  }
  return { created, removed };
}

/** Backup do arquivo antes de aplicar migrations (atualização do programa). */
export function backupBeforeMigrate(dir: string) {
  return (db: Db) => {
    createBackup(db, dir, 'pre-update');
  };
}

/** Recuperação offline: gera candidato novo, nunca sobrescreve o banco danificado. */
export function recoverToNewDatabase(opts:{dir:string;name:unknown;destination:string;password?:unknown;vaultKey?:Buffer}):BackupPreview{
 if(['','-wal','-shm'].some(ext=>existsSync(opts.destination+ext)))throw new AppError(409,'Destino já existe; escolha um novo arquivo');
 const preview=inspectBackup(opts.dir,opts.name,opts.password,opts.vaultKey);
 let created=false;
 try{withPayload(opts.dir,opts.name,opts.password,source=>{const fd=openSync(opts.destination,'wx',0o600);created=true;closeSync(fd);copyFileSync(source,opts.destination);},opts.vaultKey);const db=openDb(opts.destination,{vaultKey:opts.vaultKey});try{db.exec('DELETE FROM sessions');checkIntegrity(db);}finally{db.close();}return preview;}catch(e){if(created)for(const ext of ['','-wal','-shm'])rmSync(opts.destination+ext,{force:true});throw e;}
}
