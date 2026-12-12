import type {Db} from '../../db.ts';
import {AppError} from '../../errors.ts';
export function customerHistory(db:Db,id:string,before=Number.MAX_SAFE_INTEGER){
 if(!id||id.length>64||!Number.isSafeInteger(before)||before<=0)throw new AppError(400,'Cliente ou página inválida');
 if(!db.prepare('SELECT 1 FROM customers WHERE id=?').get(id))throw new AppError(404,'Cliente não encontrado');
 const rows=db.prepare(`SELECT s.id,s.number,s.created_at at,s.total,COALESCE((SELECT SUM(amount) FROM sale_returns r WHERE r.sale_id=s.id),0) returned,EXISTS(SELECT 1 FROM sale_cancellations c WHERE c.sale_id=s.id) cancelled
 FROM sales s WHERE s.number<? AND (s.customer_id=? OR (s.customer_id IS NULL AND EXISTS(SELECT 1 FROM receivables r WHERE r.sale_id=s.id AND r.customer_id=?))) ORDER BY s.number DESC LIMIT 51`).all(before,id,id).map(r=>({id:String(r.id),number:Number(r.number),at:Number(r.at),total:Number(r.total),returned:Number(r.returned),cancelled:!!r.cancelled}));
 const visible=rows.slice(0,50);
 return {rows:visible,next:rows.length>50?visible.at(-1)!.number:null};
}
