import {registerCommand} from '../commands.ts';
import {check,ruleError} from '../errors.ts';
import {validatePrinter,type PrinterProfile} from '../modules/peripherals/transport.ts';
import {queue,saveQueue} from '../modules/peripherals/runtime.ts';
import {retry,resolve} from '../modules/peripherals/queue.ts';
function obj(v:unknown){check(v&&typeof v==='object','Configuração inválida');return v as Record<string,unknown>;}
registerCommand({action:'printer.save',permission:'settings',parse:v=>{const d=obj(v);try{return validatePrinter({id:'principal',name:String(d.name??''),transport:d.transport as PrinterProfile['transport'],paper:d.paper as PrinterProfile['paper'],host:String(d.host??''),port:Number(d.port??9100),path:String(d.path??''),queue:String(d.queue??''),drawer:d.drawer===true,active:d.active===true});}catch(e){throw ruleError((e as Error).message);}},run:({db,now},p)=>{db.prepare('INSERT INTO printers(id,data,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at').run(p.id,JSON.stringify(p),now);return p;}});
registerCommand({action:'printer.retry',permission:'settings',parse:v=>{const d=obj(v);return {id:String(d.id),confirmed:d.confirmed===true,reason:String(d.reason??'')};},run:({db},d)=>{try{saveQueue(db,retry(queue(db),d.id,d));return {ok:true};}catch(e){throw ruleError((e as Error).message);}}});
registerCommand({action:'printer.resolve',permission:'settings',parse:v=>{const d=obj(v);return {id:String(d.id),reason:String(d.reason??'')};},run:({db},d)=>{try{saveQueue(db,resolve(queue(db),d.id,d.reason));return {ok:true};}catch(e){throw ruleError((e as Error).message);}}});
