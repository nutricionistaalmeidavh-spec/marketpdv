import type {Migration} from './index.ts';
export default {version:420,name:'devoluções imutáveis',sql:`
CREATE TABLE sale_returns(id TEXT PRIMARY KEY,sale_id TEXT NOT NULL REFERENCES sales(id),reason TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),created_at INTEGER NOT NULL,amount INTEGER NOT NULL CHECK(amount>=0),lines TEXT NOT NULL,payments TEXT NOT NULL) STRICT;
CREATE INDEX sale_returns_sale ON sale_returns(sale_id);
CREATE TRIGGER sale_returns_immutable_u BEFORE UPDATE ON sale_returns BEGIN SELECT RAISE(ABORT,'devolução imutável'); END;
CREATE TRIGGER sale_returns_immutable_d BEFORE DELETE ON sale_returns BEGIN SELECT RAISE(ABORT,'devolução imutável'); END;
`} satisfies Migration;
