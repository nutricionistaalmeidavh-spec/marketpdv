import {registerRoute} from '../routes.ts';
import {can} from '../permissions.ts';
import {operationalAlerts,dailyClosing} from '../modules/operacao/monitor.ts';
registerRoute({method:'GET',path:'/api/operacao/alertas',permission:'reports',handler:({db,user})=>operationalAlerts(db,Date.now(),{stock:can(user,'stock'),finance:can(user,'finance'),cash:can(user,'cash')})});
registerRoute({method:'GET',path:'/api/operacao/fechamentos',permission:'reports',handler:({db})=>({rows:db.prepare('SELECT day,generated_at,data FROM daily_closings ORDER BY day DESC LIMIT 30').all().map(r=>({day:r.day,generatedAt:r.generated_at,report:JSON.parse(String(r.data))}))})});
registerRoute({method:'GET',path:'/api/operacao/fechamento',permission:'reports',handler:({db,url})=>dailyClosing(db,url.searchParams.get('dia')??'')});
