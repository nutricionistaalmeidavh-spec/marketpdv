import {registerRoute} from '../routes.ts';
import {printers} from '../modules/peripherals/runtime.ts';
import type {PrintJob} from '../modules/peripherals/queue.ts';
registerRoute({method:'GET',path:'/api/printers',permission:'settings',handler:({db})=>({printers:printers(db),jobs:db.prepare("SELECT data FROM print_jobs ORDER BY created_at DESC LIMIT 100").all().map(r=>{const j=JSON.parse(String(r.data)) as PrintJob;const {bytes,...rest}=j;return rest;})})});
