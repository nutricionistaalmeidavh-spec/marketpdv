import type { Migration } from './index.ts';

// Venda gravada como registro imutável. Cancelamento é um registro novo (sale_cancellations),
// nunca alteração da venda. Formas de pagamento são validadas no código (P1 acrescenta novas).
export default {
  version: 2,
  name: 'vendas',
  sql: `
CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE CHECK (number > 0),
  command_id TEXT NOT NULL UNIQUE,
  operator_id TEXT NOT NULL REFERENCES users(id),
  operator_name TEXT NOT NULL,
  approved_by TEXT,
  customer_name TEXT,
  item_count INTEGER NOT NULL CHECK (item_count > 0),      -- em milésimos
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  discount INTEGER NOT NULL CHECK (discount >= 0 AND discount <= subtotal),
  total INTEGER NOT NULL CHECK (total = subtotal - discount),
  paid INTEGER NOT NULL CHECK (paid >= total),
  change INTEGER NOT NULL CHECK (change = paid - total),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sales_created ON sales(created_at);
CREATE INDEX sales_operator ON sales(operator_id, created_at);

CREATE TABLE sale_items (
  sale_id TEXT NOT NULL REFERENCES sales(id),
  line INTEGER NOT NULL CHECK (line > 0),
  product_id TEXT NOT NULL,
  ean TEXT,
  name TEXT NOT NULL,
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  qty INTEGER NOT NULL CHECK (qty > 0),                      -- em milésimos (1 un = 1000)
  total INTEGER NOT NULL CHECK (total >= 0),
  PRIMARY KEY (sale_id, line)
) STRICT, WITHOUT ROWID;
CREATE INDEX sale_items_product ON sale_items(product_id);

CREATE TABLE sale_payments (
  sale_id TEXT NOT NULL REFERENCES sales(id),
  line INTEGER NOT NULL CHECK (line > 0),
  method TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  PRIMARY KEY (sale_id, line)
) STRICT, WITHOUT ROWID;
CREATE INDEX sale_payments_method ON sale_payments(method);

CREATE TABLE sale_cancellations (
  sale_id TEXT PRIMARY KEY REFERENCES sales(id),
  reason TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  user_name TEXT NOT NULL,
  approved_by TEXT,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TRIGGER sales_immutable_u BEFORE UPDATE ON sales BEGIN SELECT RAISE(ABORT, 'venda é imutável'); END;
CREATE TRIGGER sales_immutable_d BEFORE DELETE ON sales BEGIN SELECT RAISE(ABORT, 'venda é imutável'); END;
CREATE TRIGGER sale_items_immutable_u BEFORE UPDATE ON sale_items BEGIN SELECT RAISE(ABORT, 'venda é imutável'); END;
CREATE TRIGGER sale_items_immutable_d BEFORE DELETE ON sale_items BEGIN SELECT RAISE(ABORT, 'venda é imutável'); END;
CREATE TRIGGER sale_payments_immutable_u BEFORE UPDATE ON sale_payments BEGIN SELECT RAISE(ABORT, 'venda é imutável'); END;
CREATE TRIGGER sale_payments_immutable_d BEFORE DELETE ON sale_payments BEGIN SELECT RAISE(ABORT, 'venda é imutável'); END;
CREATE TRIGGER sale_cancellations_immutable_u BEFORE UPDATE ON sale_cancellations BEGIN SELECT RAISE(ABORT, 'cancelamento é imutável'); END;
CREATE TRIGGER sale_cancellations_immutable_d BEFORE DELETE ON sale_cancellations BEGIN SELECT RAISE(ABORT, 'cancelamento é imutável'); END;
`,
} satisfies Migration;
