import {registerRoute} from '../routes.ts';
import {cardPayoutCandidates} from '../modules/pagamentos/card-payouts.ts';
import {localDate,addDays} from '../../src/features/shared/rules.ts';
registerRoute({method:'GET',path:'/api/card/payouts',permission:'finance',handler:({db,url})=>{
 const today=localDate(Date.now()),from=url.searchParams.get('from')??addDays(today,-30),to=url.searchParams.get('to')??addDays(today,30);
 const candidates=cardPayoutCandidates(db,from,to);
 return {candidates:candidates.slice(0,500),total:candidates.length,deposits:db.prepare("SELECT id,date,description,amount FROM fin_bank_entries WHERE status='pendente' AND amount>0 ORDER BY date DESC LIMIT 500").all(),reconciled:db.prepare("SELECT bank_entry_id,acquirer,SUM(expected) expected,SUM(actual) actual,COUNT(*) count,MAX(reason) reason,MAX(created_at) at,MAX(CASE WHEN EXISTS(SELECT 1 FROM sale_returns r WHERE r.sale_id=c.sale_id) OR EXISTS(SELECT 1 FROM sale_cancellations s WHERE s.sale_id=c.sale_id) THEN 1 ELSE 0 END) review FROM card_payout_lines c GROUP BY bank_entry_id,acquirer ORDER BY at DESC LIMIT 100").all()};
}});
