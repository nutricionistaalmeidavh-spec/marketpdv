import type {Migration} from './index.ts';
export default {version:470,name:'loja e servicos: mao de obra e ordens de servico',sql:`
ALTER TABLE products ADD COLUMN is_service INTEGER NOT NULL DEFAULT 0 CHECK (is_service IN (0,1));
CREATE TABLE service_orders (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('campo','bancada')),
  status TEXT NOT NULL CHECK (status IN ('orcamento','autorizada','execucao','concluida','faturada','cancelada')),
  customer TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  equipment TEXT NOT NULL DEFAULT '',   -- aparelho deixado na loja (bancada)
  technician TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  scheduled_at INTEGER,
  items TEXT NOT NULL DEFAULT '[]',     -- JSON [{productId, qty, price}]: qty em milésimos, preço combinado em centavos
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  auth_at INTEGER, auth_by TEXT, auth_how TEXT, auth_user TEXT, auth_total INTEGER,
  sale_id TEXT UNIQUE REFERENCES sales(id),
  cancel_reason TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX service_orders_status ON service_orders(status, number DESC);
-- Situação de cada peça na OS. Reservado = pedido - (retirado - devolvido).
CREATE TABLE service_order_parts (
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  sku TEXT NOT NULL REFERENCES products(id),
  separated INTEGER NOT NULL DEFAULT 0 CHECK (separated >= 0),
  taken INTEGER NOT NULL DEFAULT 0 CHECK (taken >= 0),
  returned INTEGER NOT NULL DEFAULT 0 CHECK (returned BETWEEN 0 AND taken),
  PRIMARY KEY (order_id, sku)
) STRICT, WITHOUT ROWID;
-- Quem levou, quem devolveu, quando e quem entregou.
CREATE TABLE service_order_moves (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  kind TEXT NOT NULL CHECK (kind IN ('saida','volta')),
  person TEXT NOT NULL,
  items TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX service_order_moves_order ON service_order_moves(order_id, at);
CREATE TABLE service_order_payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  kind TEXT NOT NULL CHECK (kind IN ('sinal','devolucao')),
  method TEXT NOT NULL CHECK (method IN ('dinheiro','pix','credito','debito')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  user_id TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX service_order_payments_order ON service_order_payments(order_id);
CREATE TRIGGER service_order_moves_no_update BEFORE UPDATE ON service_order_moves BEGIN SELECT RAISE(ABORT, 'movimento da OS é imutável'); END;
CREATE TRIGGER service_order_moves_no_delete BEFORE DELETE ON service_order_moves BEGIN SELECT RAISE(ABORT, 'movimento da OS é imutável'); END;
CREATE TRIGGER service_order_payments_no_update BEFORE UPDATE ON service_order_payments BEGIN SELECT RAISE(ABORT, 'pagamento da OS é imutável'); END;
CREATE TRIGGER service_order_payments_no_delete BEFORE DELETE ON service_order_payments BEGIN SELECT RAISE(ABORT, 'pagamento da OS é imutável'); END;
`} satisfies Migration;
