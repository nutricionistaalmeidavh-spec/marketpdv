import type { Migration } from './index.ts';

// P4 Diferenciais: comissão por vendedor. Lançamento imutável por venda; devolução gera estorno negativo.
export default {
  version: 310,
  name: 'comissoes',
  sql: `
CREATE TABLE sellers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  user_id TEXT,                    -- opcional: vendedor que também é usuário do sistema
  rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  category_rates TEXT,             -- JSON { categoria: bps }
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE commission_entries (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES sellers(id),
  sale_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('venda','estorno')),
  base_cents INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  reference TEXT NOT NULL DEFAULT '',  -- id da devolução no estorno
  created_at INTEGER NOT NULL,
  UNIQUE (sale_id, kind, reference)
) STRICT;
CREATE INDEX commission_entries_period ON commission_entries (seller_id, created_at);
`,
} satisfies Migration;
