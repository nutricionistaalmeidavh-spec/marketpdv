import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../server/migrations/index.ts';
import { openDb } from '../../server/db.ts';
import { executeCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { autoBackup, backupBeforeMigrate, createBackup, inspectBackup, listBackups, restoreBackup } from '../../server/backup.ts';
import { createLocalServer, listen } from '../../server/http.ts';
import { cmd, makeUser, openCash, PASS } from './helpers.ts';

const sale = { items: [{ productId: 'p1', name: 'Arroz', unitPrice: 1000, qty: 1000 }], payments: [{ method: 'pix', amount: 1000 }] };

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'mpdv-bkp-'));
  return { dir, dbPath: join(dir, 'marketpdv.db'), backups: join(dir, 'backups'), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('backup com checksum, prévia e restauração com cópia da base anterior', () => {
  const t = tmp();
  try {
    let db = openDb(t.dbPath);
    const ana = makeUser(db, 'ana', 'admin');
    openCash(db, ana);
    executeCommand(db,ana,cmd('product.save',{id:'p1',code:'p1',eans:[],name:'Arroz',detail:'',category:'mercearia',price:1000,cost:0,unit:'un',minStock:0,active:true}));
    executeCommand(db, ana, cmd('sale.finalize', sale));
    const m = createBackup(db, t.backups, 'manual', Date.UTC(2026, 11, 11, 12));
    assert.equal(m.kind, 'manual');
    assert.match(m.sha256, /^[a-f0-9]{64}$/);
    executeCommand(db, ana, cmd('sale.finalize', sale));
    executeCommand(db, ana, cmd('sale.finalize', sale));

    const preview = inspectBackup(t.backups, m.name);
    assert.equal(preview.sales, 1);
    assert.equal(preview.lastSaleNumber, 1);
    assert.equal(preview.users, 1);

    const out = restoreBackup({ db, dbPath: t.dbPath, dir: t.backups, name: m.name, now: Date.UTC(2026, 11, 11, 13) });
    db = out.db;
    assert.equal(db.prepare('SELECT COUNT(*) n FROM sales').get()!.n, 1);
    // A base anterior (3 vendas) ficou guardada e pode ser restaurada de volta.
    assert.equal(out.previous.kind, 'pre-restore');
    assert.equal(inspectBackup(t.backups, out.previous.name).sales, 3);
    // Numeração continua da base restaurada.
    assert.equal((executeCommand(db, ana, cmd('sale.finalize', sale)).result as any).number, 2);
    db.close();
  } finally {
    t.done();
  }
});

test('backup alterado ou nome estranho é recusado', () => {
  const t = tmp();
  try {
    const db = openDb(t.dbPath);
    makeUser(db, 'ana', 'admin');
    const m = createBackup(db, t.backups, 'manual');
    assert.throws(() => inspectBackup(t.backups, '../marketpdv'), /inválido/);
    appendFileSync(join(t.backups, m.name + '.sqlite'), 'x');
    assert.throws(() => inspectBackup(t.backups, m.name), /Checksum/);
    assert.throws(
      () => restoreBackup({ db, dbPath: t.dbPath, dir: t.backups, name: m.name }),
      /Checksum/,
    );
    // Recusa antes de fechar: a base atual segue aberta e intacta.
    assert.equal(db.isOpen, true);
    db.close();
  } finally {
    t.done();
  }
});

test('backup automático: um por dia e retenção', () => {
  const t = tmp();
  try {
    const db = openDb(t.dbPath);
    const day = 86_400_000;
    const start = Date.UTC(2026, 0, 1, 15);
    for (let i = 0; i < 20; i++) {
      autoBackup(db, t.backups, start + i * day);
      autoBackup(db, t.backups, start + i * day + 1000); // segunda checagem no mesmo dia não cria outro
    }
    const autos = listBackups(t.backups).filter((m) => m.kind === 'auto');
    assert.equal(autos.length, 14);
    db.close();
  } finally {
    t.done();
  }
});

test('atualização com migrations novas faz backup antes', () => {
  const t = tmp();
  try {
    // Simula um banco de versão anterior: só a migration 1 aplicada.
    const old = openDb(t.dbPath);
    old.exec('DROP TRIGGER sales_immutable_d');
    old.close();
    const raw = new DatabaseSync(t.dbPath);
    raw.exec("DELETE FROM schema_migrations WHERE version = 2; DROP TABLE sale_cancellations; DROP TABLE sale_payments; DROP TABLE sale_items; DROP TABLE sales;");
    raw.close();
    const db = openDb(t.dbPath, { beforeMigrate: backupBeforeMigrate(t.backups) });
    const pre = listBackups(t.backups).filter((m) => m.kind === 'pre-update');
    assert.equal(pre.length, 1);
    // Versão gravada = maior migration já aplicada (as de outras etapas, como 0200, continuam aplicadas).
    assert.equal(pre[0].schemaVersion, Math.max(...MIGRATIONS.map((m) => m.version).filter((v) => v !== 2)));
    db.close();
    // Reabrir sem migrations pendentes não cria outro.
    openDb(t.dbPath, { beforeMigrate: backupBeforeMigrate(t.backups) }).close();
    assert.equal(listBackups(t.backups).length, 1);
  } finally {
    t.done();
  }
});

test('rotas de backup: só administrador; restaurar exige confirmação e derruba sessões', async () => {
  const t = tmp();
  const db = openDb(t.dbPath);
  let current=db;
  const server = createLocalServer({ db, dbPath: t.dbPath, dataDir: t.dir, autoBackupEveryMs: 0,onDbReplaced:d=>{current=d;} });
  const port = await listen(server, 0);
  const call = async (method: string, path: string, cookie: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: (await r.json()) as any, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  try {
    const admin = (await call('POST', '/api/auth/setup', '', { username: 'dono', name: 'Dono', password: PASS })).cookie;
    makeUser(db, 'ana', 'manager');
    const gerente = (await call('POST', '/api/auth/login', '', { username: 'ana', password: PASS })).cookie;
    assert.equal((await call('GET', '/api/backups', gerente)).status, 403);
    const created = await call('POST', '/api/backups', admin, {});
    assert.equal(created.status, 200);
    const name = created.body.backup.name;
    assert.equal((await call('POST', '/api/backups/preview', admin, { name })).body.preview.users, 2);
    assert.equal((await call('POST', '/api/backups/restore', admin, { name })).status, 400);
    const restored = await call('POST', '/api/backups/restore', admin, { name, confirm: 'RESTAURAR' });
    assert.equal(restored.status, 200);
    assert.equal((await call('GET', '/api/me', admin)).status, 401);
    const again = (await call('POST', '/api/auth/login', '', { username: 'dono', password: PASS })).cookie;
    const audit = await call('GET', '/api/audit?action=backup.restore', again);
    assert.equal(audit.body.rows.length, 1);
    assert.equal((await call('GET', '/api/backups', again)).body.backups.length, 2);
  } finally {
    await new Promise((r) => server.close(r));
    if(current.isOpen)current.close();
    t.done();
  }
});
