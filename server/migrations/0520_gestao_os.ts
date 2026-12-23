import type {Migration} from './index.ts';
// Desconto combinado na OS, comissão do técnico e pedidos de aprovação que o dono responde pelo celular.
export default {version:520,name:'gestao da os',sql:`
ALTER TABLE service_orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0);
CREATE TABLE technicians (
  id TEXT PRIMARY KEY,
  -- O mesmo nome usado na OS.
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 80),
  service_bps INTEGER NOT NULL CHECK (service_bps BETWEEN 0 AND 10000),
  parts_bps INTEGER NOT NULL CHECK (parts_bps BETWEEN 0 AND 10000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at INTEGER NOT NULL
) STRICT;
-- Lançada quando a OS é cobrada. Guarda o percentual da época: mudar o cadastro não muda o que já foi ganho.
CREATE TABLE technician_commissions (
  id TEXT PRIMARY KEY,
  technician_id TEXT NOT NULL REFERENCES technicians(id),
  order_id TEXT NOT NULL REFERENCES service_orders(id),
  sale_id TEXT NOT NULL REFERENCES sales(id),
  kind TEXT NOT NULL CHECK (kind IN ('servico','estorno')),
  service_cents INTEGER NOT NULL,
  parts_cents INTEGER NOT NULL,
  service_bps INTEGER NOT NULL,
  parts_bps INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (sale_id, kind, reference)
) STRICT;
CREATE INDEX technician_commissions_period ON technician_commissions(created_at);
CREATE INDEX technician_commissions_order ON technician_commissions(order_id);
CREATE TRIGGER technician_commissions_no_update BEFORE UPDATE ON technician_commissions BEGIN SELECT RAISE(ABORT, 'comissão é imutável'); END;
CREATE TRIGGER technician_commissions_no_delete BEFORE DELETE ON technician_commissions BEGIN SELECT RAISE(ABORT, 'comissão é imutável'); END;
-- Vale para uma operação exata (request_hash), de uma pessoa, uma vez só e por pouco tempo.
CREATE TABLE approval_requests (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  permission TEXT NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  user_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado','usado','cancelado')),
  decided_by TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER
) STRICT;
CREATE INDEX approval_requests_open ON approval_requests(expires_at) WHERE status = 'pendente';
`} satisfies Migration;
