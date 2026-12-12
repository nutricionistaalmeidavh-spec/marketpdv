// Banco local do MarketPDV (node:sqlite). Um único processo escreve: o servidor local.
// Convenções (valem para todas as etapas P0–P4):
// - Migrations são aditivas e numeradas (server/migrations/NNNN_nome.ts). Nunca editar uma já
//   publicada: o checksum gravado em schema_migrations acusa a alteração na próxima abertura.
// - Dinheiro em centavos (INTEGER), quantidade em milésimos (INTEGER), datas em ms epoch (INTEGER).
// - Ids são TEXT (UUID). Registros financeiros e de venda são imutáveis: correção = novo movimento.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import {useVault,validateVault,migrateVault,encryptSetting,decryptSetting} from './vault.ts';
import { MIGRATIONS, type Migration } from './migrations/index.ts';

export type Db = DatabaseSync;

export class IntegrityError extends Error {}

export function checkIntegrity(db: Db): void {
  const rows = db.prepare('PRAGMA quick_check').all() as Record<string, unknown>[];
  if (rows.length !== 1 || Object.values(rows[0])[0] !== 'ok')
    throw new IntegrityError('Integridade do banco comprometida. Preserve o arquivo e restaure um backup.');
}

export const migrationChecksum = (m: Migration): string =>
  createHash('sha256').update(m.version + '\n' + m.name + '\n' + m.sql).digest('hex');

/** Só operações aditivas: tabelas, índices, colunas e gatilhos novos. */
const FORBIDDEN = /\b(DROP\s+(TABLE|COLUMN|INDEX|TRIGGER|VIEW)|RENAME\s+(TO|COLUMN)|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i;

export function assertAdditive(m: Migration): void {
  if (FORBIDDEN.test(m.sql)) throw new Error(`Migration ${m.version} (${m.name}) não é aditiva`);
}

export function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): number[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  ) STRICT`);
  const applied = new Map(
    (db.prepare('SELECT version, checksum FROM schema_migrations').all() as { version: number; checksum: string }[])
      .map((r) => [r.version, r.checksum]),
  );
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  sorted.forEach((m, i) => {
    if (i > 0 && sorted[i - 1].version === m.version) throw new Error(`Migration ${m.version} duplicada`);
  });
  const latestKnown = sorted.at(-1)?.version ?? 0;
  for (const v of applied.keys())
    if (v > latestKnown) throw new Error('Banco criado por uma versão mais nova do MarketPDV; atualize o programa.');
  const ran: number[] = [];
  for (const m of sorted) {
    const sum = migrationChecksum(m);
    const done = applied.get(m.version);
    if (done !== undefined) {
      if (done !== sum) throw new Error(`Migration ${m.version} (${m.name}) foi alterada depois de aplicada`);
      continue;
    }
    assertAdditive(m);
    transaction(db, () => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations(version,name,checksum,applied_at) VALUES(?,?,?,?)')
        .run(m.version, m.name, sum, Date.now());
    });
    ran.push(m.version);
  }
  return ran;
}

export function schemaVersion(db: Db): number {
  const row = db.prepare('SELECT MAX(version) v FROM schema_migrations').get() as { v: number | null } | undefined;
  return row?.v ?? 0;
}

/** Versões ainda não aplicadas (banco novo: todas). */
export function pendingMigrations(db: Db, migrations: readonly Migration[] = MIGRATIONS): number[] {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
  const applied = new Set(
    exists ? (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version) : [],
  );
  return migrations.map((m) => m.version).filter((v) => !applied.has(v));
}

export interface OpenOptions {
  vaultKey?: Buffer;
  /** Chamado antes de aplicar migrations num banco que já tem dados (backup antes da atualização). */
  beforeMigrate?: (db: Db, pending: number[]) => void;
}

/** Abre (ou cria) o banco, confere integridade e aplica as migrations pendentes. */
export function openDb(path: string, opts: OpenOptions = {}): Db {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    if (path !== ':memory:') db.exec('PRAGMA journal_mode=WAL');
    db.exec('PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
    checkIntegrity(db);
    useVault(db,opts.vaultKey);validateVault(db);
    const pending = pendingMigrations(db);
    const hasData = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
    if (pending.length && hasData) opts.beforeMigrate?.(db, pending);
    migrate(db);
    if(opts.vaultKey){db.exec('PRAGMA secure_delete=ON');const changed=transaction(db,()=>migrateVault(db));if(changed&&path!==':memory:'){db.exec('PRAGMA wal_checkpoint(TRUNCATE)');}}
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

const savepoints = new WeakMap<Db, number>();
/** Transação BEGIN IMMEDIATE; chamadas aninhadas viram savepoints. */
export function transaction<T>(db: Db, fn: () => T): T {
  const nested = db.isTransaction;
  const n = (savepoints.get(db) ?? 0) + 1;
  const sp = `sp${n}`;
  db.exec(nested ? `SAVEPOINT ${sp}` : 'BEGIN IMMEDIATE');
  if (nested) savepoints.set(db, n);
  try {
    const v = fn();
    db.exec(nested ? `RELEASE ${sp}` : 'COMMIT');
    return v;
  } catch (e) {
    if (nested) db.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
    else if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  } finally {
    if (nested) savepoints.set(db, n - 1);
  }
}

/** Numeração persistida (venda, turno...): incrementa dentro da transação do chamador. */
export function nextNumber(db: Db, key: string): number {
  const row = db
    .prepare(
      `INSERT INTO counters(key, value) VALUES(?, 1)
       ON CONFLICT(key) DO UPDATE SET value = value + 1 RETURNING value`,
    )
    .get(key) as { value: number };
  return row.value;
}

export function getSetting<T>(db: Db, key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? (JSON.parse(decryptSetting(db,key,row.value)) as T) : fallback;
}

export function setSetting(db: Db, key: string, value: unknown): void {
  const plain=JSON.stringify(value);
  const previous=db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  if(previous&&decryptSetting(db,key,String(previous.value))===plain)return;
  db.prepare(
    'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value IS NOT excluded.value',
  ).run(key, encryptSetting(db,key,plain));
}
