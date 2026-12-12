import type { Migration } from './index.ts';

// P3 Rede: dispositivos pareados (celular, tablet, caixa secundário) e inventário/recebimento pelo celular.
export default {
  version: 300,
  name: 'rede',
  sql: `
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  role TEXT NOT NULL CHECK (role IN ('caixa','movel')),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),  -- sha256; o token só existe no aparelho
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER,
  revoked_by TEXT
) STRICT;
CREATE INDEX devices_active ON devices (revoked_at, role);

-- Quantidades em milésimos. Contagens imutáveis; o fechamento gera ajustes para o ledger de estoque.
CREATE TABLE inventory_sessions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('inventario','recebimento')),
  reference TEXT,                  -- pedido de compra, no recebimento
  category TEXT,                   -- escopo opcional do inventário
  opened_by TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  closed_by TEXT,
  closed_at INTEGER,
  result TEXT                      -- JSON com diferenças e ajustes gerados
) STRICT;
CREATE TABLE inventory_counts (
  id TEXT PRIMARY KEY,             -- commandId do celular: reenvio não duplica
  session_id TEXT NOT NULL REFERENCES inventory_sessions(id),
  product_id TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli >= 0),
  mode TEXT NOT NULL CHECK (mode IN ('somar','definir')),
  device_id TEXT,
  counted_by TEXT NOT NULL,
  counted_at INTEGER NOT NULL
) STRICT;
CREATE INDEX inventory_counts_session ON inventory_counts (session_id, product_id, counted_at);
`,
} satisfies Migration;
