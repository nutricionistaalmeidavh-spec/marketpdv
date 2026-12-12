import type {Migration} from './index.ts';
export default {version:500,name:'conciliação de repasses de cartão',sql:`
CREATE TABLE card_payout_lines(bank_entry_id TEXT NOT NULL REFERENCES fin_bank_entries(id),sale_id TEXT NOT NULL REFERENCES sales(id),payment_line INTEGER NOT NULL,installment INTEGER NOT NULL CHECK(installment BETWEEN 1 AND 12),acquirer TEXT NOT NULL,expected INTEGER NOT NULL CHECK(expected>0),actual INTEGER NOT NULL CHECK(actual>=0),reason TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),PRIMARY KEY(sale_id,payment_line,installment)) STRICT;
CREATE INDEX card_payout_entry ON card_payout_lines(bank_entry_id);
CREATE TRIGGER card_payout_immutable_u BEFORE UPDATE ON card_payout_lines BEGIN SELECT RAISE(ABORT,'repasse imutável'); END;
CREATE TRIGGER card_payout_immutable_d BEFORE DELETE ON card_payout_lines BEGIN SELECT RAISE(ABORT,'repasse imutável'); END;
`} satisfies Migration;