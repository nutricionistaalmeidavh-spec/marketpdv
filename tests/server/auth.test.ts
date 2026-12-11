import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSession,
  generateRecoveryKey,
  recoverWithKey,
  sessionUser,
  setupAdmin,
  verifyPassword,
  SESSION_TTL_MS,
} from '../../server/auth.ts';
import { can, permissionsOf } from '../../server/permissions.ts';
import { freshDb, makeUser, PASS } from './helpers.ts';

test('primeiro acesso exige senha de 12+ e só cria um administrador', () => {
  const db = freshDb();
  assert.throws(() => setupAdmin(db, { username: 'dono', name: 'Dono', password: 'curta12345' }), /12/);
  const u = setupAdmin(db, { username: 'Dono', name: 'Dono', password: PASS });
  assert.equal(u.role, 'admin');
  assert.equal(u.username, 'dono');
  assert.throws(() => setupAdmin(db, { username: 'outro', name: 'Outro', password: PASS }), /já configurado/);
});

test('senha é verificada sem revelar se o login existe', () => {
  const db = freshDb();
  makeUser(db, 'ana', 'cashier');
  assert.ok(verifyPassword(db, 'ANA', PASS));
  assert.equal(verifyPassword(db, 'ana', 'errada-123456'), null);
  assert.equal(verifyPassword(db, 'ninguem', PASS), null);
  const row = db.prepare("SELECT password_hash FROM users WHERE username='ana'").get()!;
  assert.notEqual(row.password_hash, PASS);
});

test('sessão expira e cai quando a credencial muda', () => {
  const db = freshDb();
  const u = makeUser(db, 'ana', 'cashier');
  const t = createSession(db, u, 1000);
  assert.equal(sessionUser(db, t, 2000)?.id, u.id);
  assert.equal(sessionUser(db, t, 1000 + SESSION_TTL_MS + 1), null);
  const t2 = createSession(db, u, 1000);
  db.prepare('UPDATE users SET credential_version = credential_version + 1').run();
  assert.equal(sessionUser(db, t2, 2000), null);
  const stored = db.prepare('SELECT token_hash FROM sessions').all();
  assert.ok(stored.every((r) => r.token_hash !== t2));
});

test('chave de recuperação troca a senha uma única vez', () => {
  const db = freshDb();
  const u = makeUser(db, 'dono', 'admin');
  const code = generateRecoveryKey(db, u.id);
  assert.match(code, /^[a-f0-9]{48}$/);
  const nova = 'nova-senha-segura-1';
  recoverWithKey(db, { username: 'dono', code, password: nova });
  assert.ok(verifyPassword(db, 'dono', nova));
  assert.equal(verifyPassword(db, 'dono', PASS), null);
  assert.throws(() => recoverWithKey(db, { username: 'dono', code, password: 'outra-senha-123' }), /inválidos/);
});

test('perfis padrão e permissões personalizadas', () => {
  const caixa = { role: 'cashier' as const, permissions: null };
  assert.ok(can(caixa, 'sale'));
  assert.ok(!can(caixa, 'discount'));
  assert.ok(!can(caixa, 'users'));
  assert.ok(can({ role: 'cashier', permissions: ['sale', 'discount'] }, 'discount'));
  // Exclusivas do administrador nunca são delegadas, mesmo se gravadas por engano.
  assert.ok(!can({ role: 'manager', permissions: ['users' as never] }, 'users'));
  assert.ok(can({ role: 'manager', permissions: null }, 'reports'));
  assert.ok(permissionsOf({ role: 'admin', permissions: [] }).includes('backup'));
});
