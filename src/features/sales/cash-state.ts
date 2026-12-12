import {addItem,newSale} from '../../domain/cart.ts';
import type {PaymentMethod,Sale,Product} from '../../domain/types.ts';
import type {Cents} from '../../domain/money.ts';
const CUSTOMERS_DEFAULT=['Consumidor final','Maria Oliveira','Carlos Pereira'];
export const STORAGE_KEY='marketpdv:caixa:v2';
export interface Receipt {
  sale: Sale;
  products?: Product[];
  method: PaymentMethod;
  /** Pagamento misto (P1). Cupons antigos só têm `method`/`received`. */
  payments?: { method: PaymentMethod; amount: number }[];
  installments?: number;
  subtotal: Cents;
  discount: Cents;
  total: Cents;
  received: Cents;
  change: Cents;
  at: string;
}

export interface Persisted {
  sale: Sale;
  suspended: Sale[];
  nextNumber: number;
  lastReceipt: Receipt | null;
  customers: string[];
}

function demoState(): Persisted {
  let sale = newSale(154);
  sale = addItem(sale, 'p01');
  sale = addItem(sale, 'p03');
  sale = addItem(sale, 'p02', 2);
  sale = addItem(sale, 'p06');
  return { sale, suspended: [], nextNumber: 155, lastReceipt: null, customers: CUSTOMERS_DEFAULT };
}

export function loadState(key: string,search:string,storage:{getItem:(key:string)=>string|null}): Persisted {
  if (new URLSearchParams(search).has('demo')) return demoState();
  try {
    const raw = storage.getItem(key);
    if (raw) return JSON.parse(raw) as Persisted;
  } catch { /* estado corrompido: começa do zero */ }
  return { sale: newSale(1), suspended: [], nextNumber: 2, lastReceipt: null, customers: CUSTOMERS_DEFAULT };
}

export const saleNo = (n: number) => `Nº ${String(n).padStart(6, '0')}`;


export interface ServerReceipt {number:number;customer:string|null;subtotal:number;discount:number;total:number;paid:number;change:number;createdAt:number;items:{productId:string;name:string;ean:string|null;unitPrice:number;qty:number}[];payments:{method:PaymentMethod;amount:number;installments?:number}[]}
export function receiptFromServer(done:ServerReceipt):Receipt{
 let remainingChange=done.change;
 const payments=done.payments.map(p=>{const off=p.method==='dinheiro'?Math.min(p.amount,remainingChange):0;remainingChange-=off;return {method:p.method,amount:p.amount-off};});
 return {sale:{number:done.number,customer:done.customer??'Consumidor final',lines:done.items.map(i=>({productId:i.productId,qty:i.qty/1000})),discount:{kind:'value',cents:done.discount}},products:done.items.map(i=>({id:i.productId,name:i.name,detail:'',ean:i.ean??'',price:i.unitPrice,category:'',salesRank:0})),method:done.payments[0]?.method??'dinheiro',payments,installments:done.payments.find(p=>p.method==='credito')?.installments,subtotal:done.subtotal,discount:done.discount,total:done.total,received:done.paid,change:done.change,at:new Date(done.createdAt).toISOString()};
}
export function receiptPaymentAmounts(r:Receipt){
 let change=r.change;
 return (r.payments??[{method:r.method,amount:r.received}]).map(p=>{const extra=r.payments&&p.method==='dinheiro'?change:0;change-=extra;return {...p,amount:p.amount+extra};});
}
