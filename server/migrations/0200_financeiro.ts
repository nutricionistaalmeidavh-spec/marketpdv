import type { Migration } from './index.ts';

// P2 Financeiro: contas a pagar/receber, baixas, recorrências, contas bancárias e extrato OFX.
// Vencimento e competência são datas civis (TEXT AAAA-MM-DD, sem fuso); instantes em ms epoch.
// Baixas e extrato são imutáveis (correção = novo lançamento); só os campos de situação da conta
// (cancelada, valor/vencimento de parcela sem baixa) e da linha do extrato mudam.
export default {
  version: 200,
  name: 'financeiro',
  sql: `
CREATE TABLE fin_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind TEXT NOT NULL CHECK (kind IN ('pagar','receber')),
  category TEXT NOT NULL,
  party TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount > 0 AND amount <= 100000000),
  start TEXT NOT NULL,
  competence TEXT NOT NULL,
  cost_center TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  next_index INTEGER NOT NULL DEFAULT 0 CHECK (next_index >= 0)
) STRICT;

CREATE TABLE fin_accounts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('pagar','receber')),
  category TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  party TEXT NOT NULL DEFAULT '',
  cost_center TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount > 0 AND amount <= 100000000),
  due TEXT NOT NULL,
  competence TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0,1)),
  cancel_reason TEXT,
  request_id TEXT,
  installment INTEGER,
  installments INTEGER,
  rule_id TEXT REFERENCES fin_rules(id),
  rule_occurrence TEXT UNIQUE,
  interest_of TEXT REFERENCES fin_accounts(id)
) STRICT;
CREATE INDEX fin_accounts_due ON fin_accounts(kind, due);
CREATE INDEX fin_accounts_competence ON fin_accounts(competence);
CREATE INDEX fin_accounts_request ON fin_accounts(request_id);

CREATE TABLE fin_settlements (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES fin_accounts(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL,
  at INTEGER NOT NULL,
  user_id TEXT,
  bank_entry_id TEXT UNIQUE
) STRICT;
CREATE INDEX fin_settlements_account ON fin_settlements(account_id);
CREATE TRIGGER fin_settlements_immutable_u BEFORE UPDATE ON fin_settlements
  BEGIN SELECT RAISE(ABORT, 'Baixa é imutável'); END;
CREATE TRIGGER fin_settlements_immutable_d BEFORE DELETE ON fin_settlements
  BEGIN SELECT RAISE(ABORT, 'Baixa é imutável'); END;

CREATE TABLE fin_banks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  opening INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
) STRICT;

CREATE TABLE fin_bank_entries (
  id TEXT PRIMARY KEY,
  bank_id TEXT NOT NULL REFERENCES fin_banks(id),
  fitid TEXT NOT NULL,
  date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pendente','conciliado','ignorado')),
  account_id TEXT REFERENCES fin_accounts(id),
  note TEXT,
  imported_at INTEGER NOT NULL,
  UNIQUE (bank_id, fitid)
) STRICT;
CREATE INDEX fin_bank_entries_status ON fin_bank_entries(bank_id, status);
`,
} satisfies Migration;
