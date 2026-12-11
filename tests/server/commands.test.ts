import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { executeCommand, registerCommand } from '../../server/commands.ts';
import '../../server/commands/index.ts';
import { verifyPassword } from '../../server/auth.ts';
import { nextNumber } from '../../server/db.ts';
import { searchAudit } from '../../server/audit.ts';
import { check } from '../../server/errors.ts';
import { cmd, freshDb, makeUser, PASS } from './helpers.ts';

registerCommand({
  action: 'test.count',
  permission: 'sale',
  parse: (v) => v as { fail?: boolean; discount?: number },
  approval: (_ctx, d) => ((d.discount ?? 0) > 10 ? { reason: 'Desconto acima de 10% exige aprovação', permission: 'discount' } : null),
  run: ({ db }, d) => {
    const n = nextNumber(db, 'test');
    check(!d.fail, 'Falhou de propósito');
    return { n };
  },
  entity: (_d, r) => String(r.n),
});

test('mesmo commandId devolve o mesmo resultado sem executar de novo', () => {
  const db = freshDb();
  const u = makeUser(db, 'ana', 'cashier');
  const c = cmd('test.count', {});
  const a = executeCommand(db, u, c);
  const b = executeCommand(db, u, c);
  assert.deepEqual(a, { result: { n: 1 }, replayed: false });
  assert.deepEqual(b, { result: { n: 1 }, replayed: true });
  assert.deepEqual(executeCommand(db, u, cmd('test.count', {})).result, { n: 2 });
  assert.throws(() => executeCommand(db, u, { ...c, data: { other: 1 } }), /outro conteúdo/);
});

test('falha desfaz tudo: numeração, auditoria e registro do comando', () => {
  const db = freshDb();
  const u = makeUser(db, 'ana', 'cashier');
  const c = cmd('test.count', { fail: true });
  assert.throws(() => executeCommand(db, u, c), /de propósito/);
  assert.equal(searchAudit(db).rows.length, 0);
  // O mesmo id pode ser reenviado depois de corrigido o problema.
  assert.deepEqual(executeCommand(db, u, { ...c, data: {} }).result, { n: 1 });
});

test('permissão é conferida no servidor', () => {
  const db = freshDb();
  const caixa = makeUser(db, 'ana', 'cashier');
  assert.throws(() => executeCommand(db, caixa, cmd('user.create', { username: 'x', name: 'x', password: PASS, role: 'admin' })), /não permite/);
  assert.throws(() => executeCommand(db, caixa, { commandId: 'abc', action: 'test.count' }), /UUID/);
  assert.throws(() => executeCommand(db, caixa, cmd('nao.existe')), /desconhecida/);
});

test('aprovação de outro usuário com a permissão exigida', () => {
  const db = freshDb();
  const caixa = makeUser(db, 'ana', 'cashier');
  makeUser(db, 'bia', 'cashier');
  makeUser(db, 'gil', 'manager');
  assert.throws(() => executeCommand(db, caixa, cmd('test.count', { discount: 20 })), /exige aprovação/);
  assert.throws(
    () => executeCommand(db, caixa, cmd('test.count', { discount: 20, approval: { username: 'bia', password: PASS } })),
    /recusada/,
  );
  assert.throws(
    () => executeCommand(db, caixa, cmd('test.count', { discount: 20, approval: { username: 'ana', password: PASS } })),
    /recusada/,
  );
  executeCommand(db, caixa, cmd('test.count', { discount: 20, approval: { username: 'gil', password: PASS } }));
  const row = searchAudit(db, { action: 'test.count' }).rows[0];
  assert.equal(row.approvedBy, 'GIL');
  assert.equal(row.userName, 'ANA');
});

test('auditoria omite senhas e pagina por cursor', () => {
  const db = freshDb();
  const admin = makeUser(db, 'dono', 'admin');
  for (let i = 0; i < 5; i++)
    executeCommand(db, admin, cmd('user.create', { username: 'op' + i, name: 'Operador ' + i, password: PASS, role: 'cashier' }));
  const page1 = searchAudit(db, { limit: 2 });
  assert.equal(page1.rows.length, 2);
  assert.ok(page1.next);
  const page2 = searchAudit(db, { limit: 2, before: page1.next! });
  assert.ok(page2.rows[0].id < page1.rows[1].id);
  assert.equal(searchAudit(db, { q: 'user.create' }).rows.length, 5);
  const raw = db.prepare('SELECT detail FROM audit_log').all().map((r) => String(r.detail)).join();
  assert.ok(!raw.includes(PASS));
});

test('gestão de usuários protege o último administrador', () => {
  const db = freshDb();
  const admin = makeUser(db, 'dono', 'admin');
  const run = (action: string, data: unknown) => executeCommand(db, admin, cmd(action, data)).result as any;
  assert.throws(() => run('user.disable', { id: admin.id }), /próprio/);
  assert.throws(() => run('user.update', { id: admin.id, name: 'Dono', role: 'manager' }), /próprio/);
  const caixa = run('user.create', { username: 'ana', name: 'Ana', password: PASS, role: 'cashier' });
  assert.deepEqual(run('user.permissions', { id: caixa.id, permissions: ['sale', 'discount'] }).effectivePermissions, ['sale', 'discount']);
  assert.throws(() => run('user.permissions', { id: caixa.id, permissions: ['users'] }), /inválidas/);
  run('user.disable', { id: caixa.id });
  assert.equal(verifyPassword(db, 'ana', PASS), null);
});

test('chave de recuperação não fica guardada no registro de comandos', () => {
  const db = freshDb();
  const admin = makeUser(db, 'dono', 'admin');
  const c = cmd('user.recoveryKey', { id: admin.id });
  const { result } = executeCommand(db, admin, c) as { result: { code: string } };
  const stored = db.prepare('SELECT result FROM command_log').all().map((r) => String(r.result)).join();
  assert.ok(!stored.includes(result.code));
  assert.throws(() => executeCommand(db, admin, c), /não pode ser exibido/);
});
