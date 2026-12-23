// Comandos de usuários e configurações (exclusivos do administrador).
import { registerCommand } from '../commands.ts';
import { generateRecoveryKey, getUser, insertUser, publicUser, revokeUserSessions, setPassword } from '../auth.ts';
import { check, ruleError } from '../errors.ts';
import { isRole, validCustomPermissions, type Permission, type Role } from '../permissions.ts';
import { setSetting, type Db } from '../db.ts';

const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw ruleError('Dados inválidos');
  return v as Record<string, unknown>;
};
const userId = (v: unknown) => {
  const id = obj(v).id;
  check(typeof id === 'string' && id.length <= 64, 'Usuário inválido');
  return id;
};
const activeAdmins = (db: Db) =>
  (db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1").get() as { n: number }).n;
const mustGet = (db: Db, id: string) => {
  const u = getUser(db, id);
  check(u, 'Usuário não encontrado');
  return u;
};
const bump = (db: Db, id: string) => {
  db.prepare('UPDATE users SET credential_version = credential_version + 1 WHERE id = ?').run(id);
  revokeUserSessions(db, id);
};

registerCommand({
  action: 'user.create',
  permission: 'users',
  parse: (v) => obj(v),
  run: ({ db, now }, d) => publicUser(insertUser(db, { username: d.username, name: d.name, password: d.password, role: d.role }, now)),
  entity: (_d, r) => r.id,
  auditDetail: (_d, r) => ({ username: r.username, role: r.role }),
});

registerCommand({
  action: 'user.update',
  permission: 'users',
  parse: (v) => {
    const d = obj(v);
    const name = typeof d.name === 'string' ? d.name.trim() : '';
    check(name && name.length <= 120, 'Informe o nome (até 120 caracteres)');
    check(isRole(d.role), 'Perfil inválido');
    return { id: userId(v), name, role: d.role as Role };
  },
  run: ({ db, user }, d) => {
    const u = mustGet(db, d.id);
    if (u.role === 'admin' && d.role !== 'admin') {
      check(u.id !== user.id, 'Você não pode tirar o seu próprio perfil de administrador');
      check(!u.active || activeAdmins(db) > 1, 'É preciso manter ao menos um administrador ativo');
    }
    db.prepare('UPDATE users SET name = ?, role = ? WHERE id = ?').run(d.name, d.role, d.id);
    if (u.role !== d.role) {
      if (d.role === 'admin') db.prepare('UPDATE users SET permissions = NULL WHERE id = ?').run(d.id);
      bump(db, d.id);
    }
    return publicUser(mustGet(db, d.id));
  },
  entity: (d) => d.id,
  auditDetail: (d) => ({ role: d.role }),
});

registerCommand({
  action: 'user.permissions',
  permission: 'users',
  parse: (v) => {
    const p = obj(v).permissions;
    check(p === null || validCustomPermissions(p), 'Permissões inválidas');
    return { id: userId(v), permissions: p as Permission[] | null };
  },
  run: ({ db }, d) => {
    const u = mustGet(db, d.id);
    check(u.role !== 'admin', 'Administrador sempre tem todas as permissões');
    db.prepare('UPDATE users SET permissions = ? WHERE id = ?').run(
      d.permissions ? JSON.stringify(d.permissions) : null,
      d.id,
    );
    return publicUser(mustGet(db, d.id));
  },
  entity: (d) => d.id,
  auditDetail: (d) => ({ permissions: d.permissions }),
});

registerCommand({
  action: 'user.password',
  permission: 'users',
  parse: (v) => ({ id: userId(v), password: obj(v).password }),
  run: ({ db }, d) => {
    mustGet(db, d.id);
    setPassword(db, d.id, d.password);
    return publicUser(mustGet(db, d.id));
  },
  entity: (d) => d.id,
});

registerCommand({
  action: 'user.disable',
  permission: 'users',
  parse: (v) => ({ id: userId(v) }),
  run: ({ db, user }, d) => {
    const u = mustGet(db, d.id);
    check(u.id !== user.id, 'Você não pode desativar o próprio usuário');
    check(u.role !== 'admin' || !u.active || activeAdmins(db) > 1, 'É preciso manter ao menos um administrador ativo');
    db.prepare('UPDATE users SET active = 0, recovery_hash = NULL WHERE id = ?').run(d.id);
    bump(db, d.id);
    return publicUser(mustGet(db, d.id));
  },
  entity: (d) => d.id,
});

registerCommand({
  action: 'user.enable',
  permission: 'users',
  parse: (v) => ({ id: userId(v) }),
  run: ({ db }, d) => {
    mustGet(db, d.id);
    db.prepare('UPDATE users SET active = 1 WHERE id = ?').run(d.id);
    bump(db, d.id);
    return publicUser(mustGet(db, d.id));
  },
  entity: (d) => d.id,
});

registerCommand({
  action: 'user.recoveryKey',
  permission: 'users',
  parse: (v) => ({ id: userId(v) }),
  run: ({ db }, d) => ({ id: d.id, code: generateRecoveryKey(db, d.id) }),
  entity: (d) => d.id,
  secretResult: true,
});

const SETTING_KEY = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$/;
/** Chaves gerenciadas por comandos próprios, nunca por settings.set. */
const RESERVED = /^(security|backup\.lastAuto|license|store|orders|cloud)\b/;

registerCommand({
  action: 'settings.set',
  permission: 'settings',
  parse: (v) => {
    const d = obj(v);
    check(typeof d.key === 'string' && d.key.length <= 80 && SETTING_KEY.test(d.key) && !RESERVED.test(d.key), 'Chave de configuração inválida');
    check(d.value !== undefined && JSON.stringify(d.value).length <= 16_384, 'Valor de configuração inválido');
    return { key: d.key, value: d.value };
  },
  run: ({ db }, d) => {
    setSetting(db, d.key, d.value);
    return { key: d.key, value: d.value };
  },
  entity: (d) => d.key,
});
