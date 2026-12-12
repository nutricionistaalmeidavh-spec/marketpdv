import type { Migration } from './index.ts';
export default {version:400,name:'snapshot de itens vendidos',sql:`
ALTER TABLE sale_items ADD COLUMN cost_snapshot INTEGER;
ALTER TABLE sale_items ADD COLUMN category_snapshot TEXT;
ALTER TABLE sale_items ADD COLUMN unit_snapshot TEXT;
`} satisfies Migration;
