import type { Migration } from './index.ts';

// P1 Operação do mercado: turno de caixa, produtos, estoque com lotes, compras, promoções,
// clientes com fiado e fila de impressão. Movimentos (caixa e estoque) são imutáveis.
export default {
  version: 100,
  name: 'operacao',
  sql: `
CREATE TABLE cash_shifts (
  id TEXT PRIMARY KEY,
  terminal TEXT NOT NULL,
  operator_id TEXT NOT NULL REFERENCES users(id),
  opening INTEGER NOT NULL CHECK (opening >= 0),
  opened_at INTEGER NOT NULL,
  blind INTEGER NOT NULL DEFAULT 0 CHECK (blind IN (0,1)),
  closed_at INTEGER,
  counted INTEGER,
  denominations TEXT,             -- JSON [{value, qty}]
  expected INTEGER,
  difference INTEGER,
  reconciliation TEXT,            -- JSON por forma de pagamento
  note TEXT
) STRICT;
CREATE UNIQUE INDEX cash_shifts_one_open ON cash_shifts(terminal) WHERE closed_at IS NULL;
CREATE INDEX cash_shifts_opened ON cash_shifts(opened_at DESC);
CREATE TRIGGER cash_shifts_closed_immutable BEFORE UPDATE ON cash_shifts WHEN OLD.closed_at IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'turno fechado é imutável'); END;

CREATE TABLE cash_moves (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL REFERENCES cash_shifts(id),
  kind TEXT NOT NULL CHECK (kind IN ('suprimento','sangria','venda','estorno','recebimento')),
  method TEXT NOT NULL CHECK (method IN ('dinheiro','pix','credito','debito','fiado')),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  reason TEXT NOT NULL,
  ref TEXT,
  at INTEGER NOT NULL,
  user_id TEXT
) STRICT;
CREATE INDEX cash_moves_shift ON cash_moves(shift_id);
CREATE INDEX cash_moves_ref ON cash_moves(ref);
CREATE TRIGGER cash_moves_no_update BEFORE UPDATE ON cash_moves BEGIN SELECT RAISE(ABORT, 'movimento de caixa é imutável'); END;
CREATE TRIGGER cash_moves_no_delete BEFORE DELETE ON cash_moves BEGIN SELECT RAISE(ABORT, 'movimento de caixa é imutável'); END;

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  cost INTEGER NOT NULL DEFAULT 0 CHECK (cost >= 0),
  unit TEXT NOT NULL CHECK (unit IN ('un','kg')),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  parent_id TEXT REFERENCES products(id),
  tracks_lots INTEGER NOT NULL DEFAULT 0 CHECK (tracks_lots IN (0,1)),
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX products_category ON products(category);
CREATE INDEX products_parent ON products(parent_id);

CREATE TABLE product_eans (
  ean TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id)
) STRICT;
CREATE INDEX product_eans_product ON product_eans(product_id);

CREATE TABLE stock_lots (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL REFERENCES products(id),
  lot TEXT NOT NULL,
  manufactured TEXT,
  expires TEXT NOT NULL,
  cost INTEGER NOT NULL,
  received_at INTEGER NOT NULL
) STRICT;
CREATE INDEX stock_lots_sku_expires ON stock_lots(sku, expires);

CREATE TABLE stock_moves (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL REFERENCES products(id),
  kind TEXT NOT NULL CHECK (kind IN ('entrada','venda','saida','ajuste','perda','devolucao_cliente','devolucao_fornecedor')),
  qty INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL,
  lot_id TEXT REFERENCES stock_lots(id),
  reason TEXT NOT NULL,
  ref TEXT,
  at INTEGER NOT NULL,
  user_id TEXT
) STRICT;
CREATE INDEX stock_moves_sku ON stock_moves(sku, at);
CREATE INDEX stock_moves_lot ON stock_moves(lot_id);
CREATE TRIGGER stock_moves_no_update BEFORE UPDATE ON stock_moves BEGIN SELECT RAISE(ABORT, 'movimento de estoque é imutável'); END;
CREATE TRIGGER stock_moves_no_delete BEFORE DELETE ON stock_moves BEGIN SELECT RAISE(ABORT, 'movimento de estoque é imutável'); END;

CREATE TABLE stock_cost (
  sku TEXT PRIMARY KEY REFERENCES products(id),
  avg_cost INTEGER NOT NULL CHECK (avg_cost >= 0)
) STRICT;

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  document TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
) STRICT;

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  data TEXT NOT NULL,             -- JSON do pedido (linhas, recebimentos), validado em src/features/purchases
  status TEXT NOT NULL CHECK (status IN ('rascunho','enviado','parcial','recebido','cancelado')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX purchases_status ON purchases(status, created_at DESC);

CREATE TABLE payables (
  id TEXT PRIMARY KEY,
  purchase_id TEXT REFERENCES purchases(id),
  supplier_id TEXT REFERENCES suppliers(id),
  description TEXT NOT NULL,
  amount INTEGER NOT NULL,        -- negativo = crédito de devolução
  due TEXT NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('compra','credito_devolucao')),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX payables_due ON payables(due);

CREATE TABLE promotions (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,             -- JSON da regra (src/features/promotions)
  active INTEGER NOT NULL CHECK (active IN (0,1)),
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cpf TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  addresses TEXT NOT NULL DEFAULT '[]',
  credit_limit INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX customers_cpf ON customers(cpf) WHERE cpf <> '';
CREATE INDEX customers_name ON customers(name COLLATE NOCASE);

CREATE TABLE receivables (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  sale_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  paid INTEGER NOT NULL DEFAULT 0 CHECK (paid >= 0 AND paid <= amount),
  due TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX receivables_customer ON receivables(customer_id, due);

CREATE TABLE printers (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,             -- JSON do perfil (server/modules/peripherals/transport.ts)
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE print_jobs (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  printer_id TEXT NOT NULL REFERENCES printers(id),
  data TEXT NOT NULL,             -- JSON do trabalho (status, tentativas, bytes)
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX print_jobs_status ON print_jobs(status, created_at);
`,
} satisfies Migration;
