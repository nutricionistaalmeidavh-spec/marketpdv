import type {Migration} from './index.ts';
export default {version:430,name:'cobranças Pix vinculadas ao checkout',sql:`
CREATE TABLE checkout_pix(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),amount INTEGER NOT NULL CHECK(amount>0),txid TEXT NOT NULL UNIQUE,status TEXT NOT NULL CHECK(status IN ('iniciando','pendente','pago','expirado','cancelado')),payload TEXT,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,end_to_end TEXT UNIQUE,sale_id TEXT UNIQUE REFERENCES sales(id)) STRICT;
`} satisfies Migration;
