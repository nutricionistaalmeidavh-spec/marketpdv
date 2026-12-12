import type {Migration} from './index.ts';
export default {version:460,name:'saldos materializados do ledger',sql:`
CREATE TABLE stock_balance(sku TEXT NOT NULL REFERENCES products(id),lot_key TEXT NOT NULL,qty INTEGER NOT NULL,PRIMARY KEY(sku,lot_key)) STRICT, WITHOUT ROWID;
INSERT INTO stock_balance(sku,lot_key,qty) SELECT sku,COALESCE(lot_id,''),SUM(qty) FROM stock_moves GROUP BY sku,COALESCE(lot_id,'');
CREATE TRIGGER stock_balance_insert AFTER INSERT ON stock_moves BEGIN
 INSERT INTO stock_balance(sku,lot_key,qty) VALUES(new.sku,COALESCE(new.lot_id,''),new.qty)
 ON CONFLICT(sku,lot_key) DO UPDATE SET qty=qty+excluded.qty;
END;
CREATE INDEX stock_moves_ref_kind ON stock_moves(ref,kind);
`} satisfies Migration;