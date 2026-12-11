-- P2 Financeiro. Numeração 02xx reservada para P2; o executor de migrations do P0 aplica em ordem.
-- Valores em centavos (INTEGER). Datas civis em TEXT AAAA-MM-DD; instantes em TEXT ISO-8601 UTC.
CREATE TABLE IF NOT EXISTS fin_conta (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('pagar', 'receber')),
  categoria TEXT NOT NULL,
  descricao TEXT NOT NULL CHECK (length(descricao) BETWEEN 1 AND 120),
  parte TEXT NOT NULL DEFAULT '',
  centro_custo TEXT NOT NULL DEFAULT '',
  valor INTEGER NOT NULL CHECK (valor > 0 AND valor <= 100000000),
  vencimento TEXT NOT NULL,
  competencia TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  criado_por TEXT,
  cancelada INTEGER NOT NULL DEFAULT 0 CHECK (cancelada IN (0, 1)),
  motivo_cancelamento TEXT,
  request_id TEXT,
  parcela INTEGER,
  parcelas INTEGER,
  regra_id TEXT,
  regra_ocorrencia TEXT UNIQUE,
  juros_de TEXT REFERENCES fin_conta(id)
);
CREATE INDEX IF NOT EXISTS fin_conta_venc ON fin_conta (tipo, vencimento);
CREATE INDEX IF NOT EXISTS fin_conta_comp ON fin_conta (competencia);
CREATE INDEX IF NOT EXISTS fin_conta_req ON fin_conta (request_id);

-- Baixas são imutáveis: estorno é um lançamento novo, nunca UPDATE/DELETE.
CREATE TABLE IF NOT EXISTS fin_baixa (
  id TEXT PRIMARY KEY,
  conta_id TEXT NOT NULL REFERENCES fin_conta(id),
  valor INTEGER NOT NULL CHECK (valor > 0),
  forma TEXT NOT NULL,
  em TEXT NOT NULL,
  por TEXT,
  turno_id TEXT,
  extrato_id TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS fin_baixa_conta ON fin_baixa (conta_id);

CREATE TABLE IF NOT EXISTS fin_regra (
  id TEXT PRIMARY KEY,
  descricao TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('pagar', 'receber')),
  categoria TEXT NOT NULL,
  parte TEXT NOT NULL DEFAULT '',
  valor INTEGER NOT NULL CHECK (valor > 0),
  inicio TEXT NOT NULL,
  competencia TEXT NOT NULL,
  centro_custo TEXT NOT NULL DEFAULT '',
  ativa INTEGER NOT NULL DEFAULT 1,
  proximo_indice INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fin_banco (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  saldo_inicial INTEGER NOT NULL,
  ativa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS fin_extrato (
  id TEXT PRIMARY KEY,
  banco_id TEXT NOT NULL REFERENCES fin_banco(id),
  fitid TEXT NOT NULL,
  data TEXT NOT NULL,
  valor INTEGER NOT NULL,
  descricao TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pendente', 'conciliado', 'ignorado')),
  conta_id TEXT REFERENCES fin_conta(id),
  observacao TEXT,
  importado_em TEXT NOT NULL,
  UNIQUE (banco_id, fitid)
);
CREATE INDEX IF NOT EXISTS fin_extrato_status ON fin_extrato (banco_id, status);
