import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertAdditive, migrate, nextNumber, openDb, schemaVersion, transaction } from '../../server/db.ts';
import { MIGRATIONS } from '../../server/migrations/index.ts';
import { freshDb } from './helpers.ts';

test('migrations publicadas são aditivas e com números únicos', () => {
  const versions = MIGRATIONS.map((m) => m.version);
  assert.equal(new Set(versions).size, versions.length);
  for (const m of MIGRATIONS) assertAdditive(m);
});

test('migration destrutiva é recusada', () => {
  assert.throws(() => assertAdditive({ version: 9, name: 'x', sql: 'DROP TABLE users' }), /não é aditiva/);
  assert.throws(() => assertAdditive({ version: 9, name: 'x', sql: 'ALTER TABLE a RENAME TO b' }), /não é aditiva/);
});

test('abrir o banco aplica migrations uma vez e reabrir não reaplica', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mpdv-'));
  try {
    const path = join(dir, 'a.db');
    const db = openDb(path);
    assert.equal(schemaVersion(db), Math.max(...MIGRATIONS.map((m) => m.version)));
    db.close();
    const again = openDb(path);
    assert.deepEqual(migrate(again), []);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('migration alterada depois de aplicada é detectada', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, [{ version: 1, name: 'a', sql: 'CREATE TABLE t(x INTEGER)' }]);
  assert.throws(() => migrate(db, [{ version: 1, name: 'a', sql: 'CREATE TABLE t(y INTEGER)' }]), /alterada/);
});

test('banco de versão mais nova é recusado', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, [{ version: 5, name: 'nova', sql: 'CREATE TABLE t(x INTEGER)' }]);
  assert.throws(() => migrate(db, [{ version: 1, name: 'a', sql: 'CREATE TABLE u(x INTEGER)' }]), /mais nova/);
});

test('migration com erro não deixa nada aplicado', () => {
  const db = new DatabaseSync(':memory:');
  assert.throws(() => migrate(db, [{ version: 1, name: 'ruim', sql: 'CREATE TABLE t(x INTEGER); CREATE TABLE t(x INTEGER);' }]));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='t'").get()!.n, 0);
  assert.equal(schemaVersion(db), 0);
});

test('migrations de etapas diferentes aplicam fora de ordem (lacuna preenchida depois)', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, [{ version: 100, name: 'p1', sql: 'CREATE TABLE p1(x INTEGER)' }, { version: 1, name: 'a', sql: 'CREATE TABLE a(x INTEGER)' }]);
  const ran = migrate(db, [
    { version: 1, name: 'a', sql: 'CREATE TABLE a(x INTEGER)' },
    { version: 2, name: 'b', sql: 'CREATE TABLE b(x INTEGER)' },
    { version: 100, name: 'p1', sql: 'CREATE TABLE p1(x INTEGER)' },
  ]);
  assert.deepEqual(ran, [2]);
});

test('numeração persistida é sequencial e desfeita junto com a transação', () => {
  const db = freshDb();
  assert.equal(transaction(db, () => nextNumber(db, 'sale')), 1);
  assert.throws(() => transaction(db, () => (nextNumber(db, 'sale'), assert.fail('x'))));
  assert.equal(transaction(db, () => nextNumber(db, 'sale')), 2);
});

test('transação aninhada desfaz só o savepoint', () => {
  const db = freshDb();
  transaction(db, () => {
    nextNumber(db, 'a');
    assert.throws(() => transaction(db, () => (nextNumber(db, 'a'), assert.fail('x'))));
  });
  assert.equal(transaction(db, () => nextNumber(db, 'a')), 2);
});

test('auditoria não aceita alteração nem exclusão', () => {
  const db = freshDb();
  db.prepare("INSERT INTO audit_log(at, action) VALUES(1, 'x')").run();
  assert.throws(() => db.exec("UPDATE audit_log SET action = 'y'"), /imutável/);
  assert.throws(() => db.exec('DELETE FROM audit_log'), /imutável/);
});
