import type {Migration} from './index.ts';
// Execução vinda do celular do técnico, número de série, garantia e contrato de manutenção.
export default {version:500,name:'campo e pos-venda',sql:`
ALTER TABLE products ADD COLUMN warranty_days INTEGER NOT NULL DEFAULT 0 CHECK (warranty_days BETWEEN 0 AND 3650);
ALTER TABLE service_orders ADD COLUMN field_type TEXT NOT NULL DEFAULT '';
-- Sobe quando a loja reabre um serviço que o técnico já tinha concluído.
ALTER TABLE service_orders ADD COLUMN field_round INTEGER NOT NULL DEFAULT 0;
-- Serviço sem cobrança: 'garantia' de outra OS ou visita de 'contrato'.
ALTER TABLE service_orders ADD COLUMN coverage TEXT NOT NULL DEFAULT '' CHECK (coverage IN ('','garantia','contrato'));
ALTER TABLE service_orders ADD COLUMN coverage_ref TEXT;
ALTER TABLE service_orders ADD COLUMN completed_at INTEGER;
CREATE INDEX service_orders_coverage ON service_orders(coverage_ref) WHERE coverage_ref IS NOT NULL;
-- Último retrato recebido do celular. Chega inteiro: receber de novo troca, nunca soma.
CREATE TABLE service_order_field (
  order_id TEXT PRIMARY KEY REFERENCES service_orders(id),
  seq INTEGER NOT NULL,
  doc TEXT NOT NULL,
  reviewed_round INTEGER,
  updated_at INTEGER NOT NULL
) STRICT;
-- Dinheiro que o técnico recebeu. Só vira caixa quando alguém da loja confirma.
CREATE TABLE service_order_receipts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  method TEXT NOT NULL CHECK (method IN ('dinheiro','pix','credito','debito')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  person TEXT NOT NULL,
  at INTEGER NOT NULL,
  accepted INTEGER CHECK (accepted IN (0,1)),
  reason TEXT NOT NULL DEFAULT '',
  decided_by TEXT,
  decided_at INTEGER
) STRICT;
CREATE INDEX service_order_receipts_order ON service_order_receipts(order_id);
CREATE TRIGGER service_order_receipts_decided BEFORE UPDATE ON service_order_receipts WHEN old.accepted IS NOT NULL BEGIN SELECT RAISE(ABORT, 'recebimento já conferido'); END;
CREATE TRIGGER service_order_receipts_no_delete BEFORE DELETE ON service_order_receipts BEGIN SELECT RAISE(ABORT, 'recebimento é imutável'); END;
CREATE TABLE service_order_files (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  kind TEXT NOT NULL CHECK (kind IN ('foto','assinatura')),
  moment TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL,
  -- Nome do arquivo na pasta de fotos; vazio enquanto não baixou.
  file TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX service_order_files_order ON service_order_files(order_id, at);
CREATE INDEX service_order_files_missing ON service_order_files(at) WHERE file = '';
CREATE TABLE service_order_serials (
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  sku TEXT NOT NULL REFERENCES products(id),
  serial TEXT NOT NULL,
  PRIMARY KEY (order_id, sku, serial)
) STRICT, WITHOUT ROWID;
CREATE INDEX service_order_serials_serial ON service_order_serials(serial);
-- Prazo combinado na conclusão. Mudar o cadastro do produto depois não muda garantia já dada.
CREATE TABLE service_order_warranties (
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  sku TEXT NOT NULL REFERENCES products(id),
  days INTEGER NOT NULL CHECK (days > 0),
  until TEXT NOT NULL,
  PRIMARY KEY (order_id, sku)
) STRICT, WITHOUT ROWID;
CREATE TABLE service_contracts (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  customer TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  technician TEXT NOT NULL DEFAULT '',
  field_type TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK (amount >= 0),
  -- Dia do vencimento (1 a 28) e próximo mês a cobrar.
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  next_charge TEXT NOT NULL,
  -- Visita a cada N meses; zero é contrato sem visita marcada.
  visit_months INTEGER NOT NULL DEFAULT 0 CHECK (visit_months BETWEEN 0 AND 24),
  next_visit TEXT,
  status TEXT NOT NULL CHECK (status IN ('ativo','pausado','encerrado')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
`} satisfies Migration;
