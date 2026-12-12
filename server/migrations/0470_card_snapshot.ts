import type {Migration} from './index.ts';
export default {version:470,name:'snapshot financeiro do cartão',sql:`
ALTER TABLE sale_payments ADD COLUMN fee_cents INTEGER CHECK(fee_cents IS NULL OR (fee_cents>=0 AND fee_cents<=amount));
ALTER TABLE sale_payments ADD COLUMN installments INTEGER CHECK(installments IS NULL OR installments BETWEEN 1 AND 12);
ALTER TABLE sale_payments ADD COLUMN acquirer TEXT;
ALTER TABLE sale_payments ADD COLUMN first_due_days INTEGER CHECK(first_due_days IS NULL OR first_due_days BETWEEN 0 AND 60);
`} satisfies Migration;
