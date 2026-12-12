import type {Migration} from './index.ts';
export default {version:480,name:'fechamentos diários locais',sql:`
CREATE TABLE daily_closings(day TEXT PRIMARY KEY,generated_at INTEGER NOT NULL,data TEXT NOT NULL) STRICT;
`} satisfies Migration;
