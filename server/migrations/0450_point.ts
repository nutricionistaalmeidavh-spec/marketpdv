import type {Migration} from './index.ts';
export default {version:450,name:'pagamento integrado Point',sql:`
CREATE TABLE checkout_point(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),amount INTEGER NOT NULL CHECK(amount>0),method TEXT NOT NULL CHECK(method IN ('credito','debito')),installments INTEGER NOT NULL,terminal TEXT NOT NULL,status TEXT NOT NULL,order_id TEXT UNIQUE,payment_id TEXT UNIQUE,created_at INTEGER NOT NULL,sale_id TEXT UNIQUE REFERENCES sales(id)) STRICT;
`} satisfies Migration;
