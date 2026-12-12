import { registerRoute } from '../routes.ts';
import {discardablePoint} from '../modules/pagamentos/point.ts';
import { AppError } from '../errors.ts';
import { getSale, lastSaleNumber } from '../commands/sales.ts';

// Última venda do operador logado (reimpressão do cupom, F11) e próximo número.
registerRoute({
  method: 'GET',
  path: '/api/sales/last',
  permission: 'sale',
  handler: ({ db, user }) => {
    const r = db.prepare('SELECT id FROM sales WHERE operator_id = ? ORDER BY number DESC LIMIT 1').get(user!.id) as { id: string } | undefined;
    return { sale: r ? getSale(db, { id: r.id }) : null, nextNumber: lastSaleNumber(db) + 1 };
  },
});

registerRoute({
  method: 'GET',
  path: '/api/sales/by-number',
  permission: 'reports',
  handler: ({ db, url }) => {
    const n = Number(url.searchParams.get('number'));
    if (!Number.isSafeInteger(n) || n < 1) throw new AppError(400, 'Número inválido');
    const sale = getSale(db, { number: n });
    if (!sale) throw new AppError(404, 'Venda não encontrada');
    return { sale };
  },
});

registerRoute({method:'GET',path:'/api/sales/by-command',permission:'sale',handler:({db,user,url})=>{
  const key=url.searchParams.get('id')??'';if(!/^[a-f0-9-]{36}$/i.test(key))throw new AppError(400,'Chave inválida');
  const r=db.prepare('SELECT id FROM sales WHERE command_id=? AND operator_id=?').get(key,user!.id) as {id:string}|undefined;
  const pix=db.prepare('SELECT status,amount FROM checkout_pix WHERE id=? AND user_id=?').get(key,user!.id);
  return {sale:r?getSale(db,{id:r.id}):null,pix:pix??null,canDiscard:!r&&(!pix||pix.status==='cancelado')&&discardablePoint(db,key,user!.id)};
}});

import {previewReturn,exchangeQuote} from '../commands/returns.ts';
registerRoute({method:'POST',path:'/api/sales/return-preview',permission:'return',handler:({db,body})=>{const d=body as {saleId:string,lines:{itemId:string,qty:number,restock?:boolean}[]};if(!d||!Array.isArray(d.lines)||typeof d.saleId!=='string')throw new AppError(400,'Devolução inválida');return previewReturn(db,d.saleId,d.lines);}});

registerRoute({method:'POST',path:'/api/sales/exchange-preview',permission:'return',handler:({db,body})=>{const d=body as {saleId:string,lines:{itemId:string,qty:number,restock?:boolean}[],replacement:{sku:string,qty:number}};if(!d||!Array.isArray(d.lines)||!d.replacement||typeof d.saleId!=='string')throw new AppError(400,'Troca inválida');const q=exchangeQuote(db,d.saleId,d.lines,d.replacement);return {total:q.total,returned:q.returned.amount,difference:q.difference};}});
