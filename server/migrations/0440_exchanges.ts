import type {Migration} from './index.ts';
export default {version:440,name:'trocas vinculadas',sql:`
CREATE TABLE sale_exchanges(return_id TEXT PRIMARY KEY REFERENCES sale_returns(id),new_sale_id TEXT NOT NULL UNIQUE REFERENCES sales(id),difference INTEGER NOT NULL) STRICT;
CREATE TRIGGER sale_exchanges_immutable_u BEFORE UPDATE ON sale_exchanges BEGIN SELECT RAISE(ABORT,'troca imutável'); END;
CREATE TRIGGER sale_exchanges_immutable_d BEFORE DELETE ON sale_exchanges BEGIN SELECT RAISE(ABORT,'troca imutável'); END;
`} satisfies Migration;
