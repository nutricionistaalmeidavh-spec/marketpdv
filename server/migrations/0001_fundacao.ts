import type { Migration } from './index.ts';

// Fundação: configurações, numeração, usuários, sessões, auditoria e idempotência de comandos.
export default {
  version: 1,
  name: 'fundacao',
  sql: `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL CHECK (value >= 0)
) STRICT;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','cashier')),
  permissions TEXT,                -- JSON com a lista de permissões; NULL = padrão do perfil
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  recovery_hash TEXT,              -- chave de recuperação de uso único (sha256)
  credential_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,     -- sha256 do token; o token em si só existe no cookie
  user_id TEXT NOT NULL REFERENCES users(id),
  credential_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expires ON sessions(expires_at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  user_id TEXT,
  user_name TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  command_id TEXT,
  approved_by TEXT,
  detail TEXT                      -- JSON curto, nunca senha ou token
) STRICT;
CREATE INDEX audit_at ON audit_log(at DESC);
CREATE INDEX audit_action ON audit_log(action);
CREATE INDEX audit_user ON audit_log(user_id);
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'auditoria é imutável'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'auditoria é imutável'); END;

CREATE TABLE command_log (
  command_id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  user_id TEXT,
  request_hash TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE TRIGGER command_log_no_update BEFORE UPDATE ON command_log
  BEGIN SELECT RAISE(ABORT, 'registro de comandos é imutável'); END;
`,
} satisfies Migration;
