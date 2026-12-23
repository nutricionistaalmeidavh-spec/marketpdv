import type {Migration} from './index.ts';
// Nota fiscal: perfis de imposto, documentos, histórico e XML. O XML fica no banco para entrar no backup.
export default {version:510,name:'fiscal',sql:`
CREATE TABLE fiscal_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('produto','servico')),
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE product_tax (
  product_id TEXT PRIMARY KEY REFERENCES products(id),
  profile_id TEXT NOT NULL REFERENCES fiscal_profiles(id),
  ncm TEXT NOT NULL DEFAULT '',
  cest TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX product_tax_profile ON product_tax(profile_id);
-- Quem já recebeu nota: preenche sozinho na próxima vez.
CREATE TABLE fiscal_recipients (
  doc TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX fiscal_recipients_name ON fiscal_recipients(name COLLATE NOCASE);
CREATE TABLE fiscal_documents (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('nfce','nfe','nfse')),
  env TEXT NOT NULL CHECK (env IN ('homologacao','producao')),
  series INTEGER NOT NULL CHECK (series BETWEEN 1 AND 49999),
  number INTEGER NOT NULL CHECK (number > 0),
  sale_id TEXT NOT NULL REFERENCES sales(id),
  -- 'produtos' ou 'servico:<perfil>': a mesma parte da venda nunca tem duas notas valendo.
  part TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pronta','enviando','contingencia','autorizada','rejeitada','cancelando','cancelada','inutilizando','inutilizada')),
  customer TEXT NOT NULL DEFAULT '',
  total INTEGER NOT NULL CHECK (total > 0),
  -- Retrato do que vai na nota: mudar o cadastro depois não muda nota já criada.
  doc TEXT NOT NULL,
  key TEXT NOT NULL DEFAULT '',
  protocol TEXT NOT NULL DEFAULT '',
  city_number TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  request TEXT NOT NULL DEFAULT '',
  offline INTEGER NOT NULL DEFAULT 0 CHECK (offline IN (0,1)),
  tries INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  authorized_at INTEGER,
  updated_at INTEGER NOT NULL,
  UNIQUE (kind, env, series, number)
) STRICT;
CREATE UNIQUE INDEX fiscal_documents_part ON fiscal_documents(sale_id, part) WHERE status NOT IN ('cancelada','inutilizada','inutilizando');
CREATE INDEX fiscal_documents_open ON fiscal_documents(next_at) WHERE status IN ('pronta','enviando','contingencia','cancelando','inutilizando');
CREATE INDEX fiscal_documents_recent ON fiscal_documents(created_at DESC);
CREATE TABLE fiscal_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL REFERENCES fiscal_documents(id),
  at INTEGER NOT NULL,
  what TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX fiscal_events_document ON fiscal_events(document_id, id);
CREATE TRIGGER fiscal_events_no_update BEFORE UPDATE ON fiscal_events BEGIN SELECT RAISE(ABORT, 'histórico fiscal é imutável'); END;
CREATE TRIGGER fiscal_events_no_delete BEFORE DELETE ON fiscal_events BEGIN SELECT RAISE(ABORT, 'histórico fiscal é imutável'); END;
-- XML comprimido: 'assinado' é o que foi enviado; 'autorizado' é o que vale; 'cancelamento' é o evento.
CREATE TABLE fiscal_files (
  document_id TEXT NOT NULL REFERENCES fiscal_documents(id),
  what TEXT NOT NULL CHECK (what IN ('assinado','autorizado','cancelamento')),
  body BLOB NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (document_id, what)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER fiscal_files_kept_u BEFORE UPDATE ON fiscal_files WHEN old.what <> 'assinado' BEGIN SELECT RAISE(ABORT, 'XML autorizado é imutável'); END;
CREATE TRIGGER fiscal_files_kept_d BEFORE DELETE ON fiscal_files WHEN old.what <> 'assinado' BEGIN SELECT RAISE(ABORT, 'XML autorizado é imutável'); END;
CREATE TRIGGER fiscal_documents_no_delete BEFORE DELETE ON fiscal_documents BEGIN SELECT RAISE(ABORT, 'nota fiscal não é apagada'); END;
`} satisfies Migration;
