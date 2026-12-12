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
export function createBackup(db: Db, dir: string, kind: BackupKind, now = Date.now()): BackupManifest {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `MarketPDV-${new Date(now).toISOString().replace(/[:.]/g, '-')}-${kind}`;
  const file = join(dir, name + '.sqlite');
  if (existsSync(file)) throw new AppError(409, 'Já existe um backup com este horário; tente de novo');
  const tmp = file + '.' + randomUUID() + '.tmp';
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
    const manifest: BackupManifest = {
      format: 'MARKETPDV_BACKUP',
      version: 1,
      name,
      kind,
      createdAt: now,
      size: lstatSync(tmp).size,
      sha256: sha256File(tmp),
      schemaVersion: version,
    };
    renameSync(tmp, file);
    writeFileSync(join(dir, name + '.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    return manifest;
  } finally {
    rmSync(tmp, { force: true });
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
export function inspectBackup(dir: string, rawName: unknown): BackupPreview {
  const name = checkName(rawName);
  const file = join(dir, name + '.sqlite');
  const manifest = listBackups(dir).find((m) => m.name === name);
  if (!manifest || !existsSync(file)) throw new AppError(404, 'Backup não encontrado');
  const st = lstatSync(file);
  if (!st.isFile() || st.size > BACKUP_LIMIT) throw new AppError(400, 'Arquivo de backup inválido');
  if (st.size !== manifest.size || sha256File(file) !== manifest.sha256)
    throw new AppError(400, 'Checksum não confere: o arquivo de backup foi alterado ou está corrompido');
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
export function restoreBackup(opts: { db: Db; dbPath: string; dir: string; name: unknown; now?: number }): {
  db: Db;
  previous: BackupManifest;
  preview: BackupPreview;
} {
  const preview = inspectBackup(opts.dir, opts.name);
  const previous = createBackup(opts.db, opts.dir, 'pre-restore', opts.now);
  const source = join(opts.dir, preview.manifest.name + '.sqlite');
  const tmp = opts.dbPath + '.' + randomUUID() + '.restore';
  copyFileSync(source, tmp);
  chmodSync(tmp, 0o600);
  opts.db.close();
  try {
    for (const ext of ['-wal', '-shm']) rmSync(opts.dbPath + ext, { force: true });
    renameSync(tmp, opts.dbPath);
    const db = openDb(opts.dbPath);
    try{db.exec('DELETE FROM sessions');return { db, previous, preview };}catch(e){db.close();throw e;}
  } catch (e) {
    rmSync(tmp, { force: true });
    // Algo deu errado depois de fechar: volta a base anterior a partir da cópia pre-restore.
    for(const ext of ['-wal','-shm'])rmSync(opts.dbPath+ext,{force:true});
    copyFileSync(join(opts.dir, previous.name + '.sqlite'), opts.dbPath);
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
    rmSync(join(dir, m.name + '.sqlite'), { force: true });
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
