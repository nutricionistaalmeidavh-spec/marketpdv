import type { Migration } from './index.ts';
// Preserva lançamentos legados e liga contas por chave de origem.
export default {version:410,name:'integração financeira da operação',sql:`
INSERT OR IGNORE INTO fin_accounts(id,kind,category,name,party,amount,due,competence,created_at,request_id)
SELECT 'origem:'||r.id,'receber','fiado','Fiado de venda',substr(c.name,1,120),r.amount,r.due,date(r.created_at/1000,'unixepoch','-3 hours'),r.created_at,r.id
FROM receivables r JOIN customers c ON c.id=r.customer_id
WHERE NOT EXISTS(SELECT 1 FROM fin_accounts f WHERE f.request_id=r.id);
INSERT OR IGNORE INTO fin_accounts(id,kind,category,name,party,amount,due,competence,created_at,request_id)
SELECT 'origem:compra:'||p.id,CASE WHEN p.amount>0 THEN 'pagar' ELSE 'receber' END,CASE WHEN p.amount>0 THEN 'mercadoria' ELSE 'credito_fornecedor' END,substr(p.description,1,120),substr(s.name,1,120),abs(p.amount),p.due,date(p.created_at/1000,'unixepoch','-3 hours'),p.created_at,'compra:'||p.id
FROM payables p JOIN suppliers s ON s.id=p.supplier_id
WHERE p.amount<>0 AND NOT EXISTS(SELECT 1 FROM fin_accounts f WHERE f.request_id='compra:'||p.id);
INSERT OR IGNORE INTO fin_settlements(id,account_id,amount,method,at)
SELECT 'origem:baixa:'||r.id,'origem:'||r.id,r.paid,'outro',r.created_at FROM receivables r JOIN fin_accounts f ON f.id='origem:'||r.id WHERE r.paid>0;
INSERT OR IGNORE INTO fin_settlements(id,account_id,amount,method,at)
SELECT 'origem:baixa:compra:'||p.id,'origem:compra:'||p.id,abs(p.paid),'outro',p.created_at FROM payables p JOIN fin_accounts f ON f.id='origem:compra:'||p.id WHERE p.paid<>0;
`} satisfies Migration;
