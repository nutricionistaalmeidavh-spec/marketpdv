import type {Migration} from './index.ts';
export default {version:470,name:'loja e servicos: mao de obra e ordens de servico',sql:`
ALTER TABLE products ADD COLUMN is_service INTEGER NOT NULL DEFAULT 0 CHECK (is_service IN (0,1));
CREATE TABLE service_orders (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('aberta','concluida','faturada','cancelada')),
  customer TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  technician TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  items TEXT NOT NULL DEFAULT '[]',   -- JSON [{productId, qty}] com qty em milésimos
  sale_id TEXT UNIQUE REFERENCES sales(id),
  cancel_reason TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX service_orders_status ON service_orders(status, number DESC);
`} satisfies Migration;
