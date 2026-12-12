import type {Migration} from './index.ts';
export default {version:490,name:'vínculo individual de cliente na venda',sql:`
ALTER TABLE sales ADD COLUMN customer_id TEXT REFERENCES customers(id);
CREATE INDEX sales_customer_number ON sales(customer_id,number DESC);
CREATE INDEX receivables_sale ON receivables(sale_id);
`} satisfies Migration;
