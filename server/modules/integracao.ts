// Adaptadores reais do P1/P2 para as portas de rede e gestão. Sem dados fictícios.
import { randomUUID } from 'node:crypto';
import type { Ports } from './ports.ts';
import * as repo from './p1/repo.ts';
import { adjustTo, balance, lotBalances,stockBalances } from '../../src/features/stock/ledger.ts';
import { addDays, localDate } from '../../src/features/shared/rules.ts';
import { loadSales } from './relatorios/vendas.ts';
import { sugerirCompra } from './compras/sugestao.ts';
import { ruleError } from '../errors.ts';

const timestamp = (day: string) => Date.parse(day + 'T00:00:00-03:00');
export const defaultPorts: Required<Ports> = {
  products: db => repo.loadCatalog(db).map(p => ({ ...p, internalCode: p.code })),
  stock: (db, id) => {
    const p = repo.loadCatalog(db,[id])[0];
    return p ? {qtyMilli: balance(repo.loadStockSnapshot(db,[id]),id),minMilli:p.minStock} : null;
  },
  applyAdjustments: (db, adjustments, ctx) => {
    const products = new Map(repo.loadCatalog(db,adjustments.map(a=>a.productId)).map(p=>[p.id,p]));
    for (const a of adjustments) {
      const p = products.get(a.productId);
      if (!p?.active || p.service) throw ruleError('Produto inexistente ou inativo no inventário');
      const before = repo.loadStockSnapshot(db,[p.id]);
      const target = balance(before,p.id) + a.qtyMilli;
      if (target < 0) throw ruleError('Contagem negativa');
      // Para lote rastreado não inventar validade nem deslocar saldo entre lotes.
      if (p.tracksLots && lotBalances(before,p.id).length) throw ruleError('Ajuste de produto com lote exige conferência por lote');
      const after = adjustTo(before,{id:randomUUID(),sku:p.id,counted:target,reason:'Inventário '+a.reference},ctx.now);
      repo.saveStock(db,before,after,ctx.userId);
    }
  },
  purchaseOrder: (db,id) => {
    const p = repo.loadPurchases(db).purchases.find(p=>p.id===id && ['enviado','parcial','rascunho'].includes(p.status));
    return p ? new Map(p.lines.filter(l=>l.qty>l.received).map(l=>[l.sku,l.qty-l.received])) : null;
  },
  purchaseInputs: (db,days) => {
    const today=localDate(Date.now());
    const dates=Array.from({length:days},(_,i)=>addDays(today,i-days+1));
    const indices=new Map(dates.map((d,i)=>[d,i]));
    const catalog=repo.loadCatalog(db).filter(p=>p.active&&!p.service);
    const book=repo.loadStockSnapshot(db,catalog.map(p=>p.id));
    const daily=new Map(catalog.map(p=>[p.id,Array<number>(days).fill(0)]));
    for(const sale of loadSales(db,timestamp(dates[0]),timestamp(addDays(today,1)))) {
      if(sale.status!=='concluida') continue;
      const i=indices.get(localDate(Date.parse(sale.at)));
      if(i===undefined) continue;
      for(const l of sale.lines){const row=daily.get(l.productId);if(row)row[i]+=l.qtyMilli-(l.returnedQtyMilli??0);}
    }
    const pending=new Map<string,number>();
    for(const p of repo.loadPurchases(db).purchases.filter(p=>['enviado','parcial'].includes(p.status)))
      for(const l of p.lines)pending.set(l.sku,(pending.get(l.sku)??0)+Math.max(0,l.qty-l.received));
    const quantities=stockBalances(book);
    return catalog.map(p=>({productId:p.id,name:p.name,vendasDiarias:daily.get(p.id)!,estoqueMilli:quantities.get(p.id)??0,minimoMilli:p.minStock,pedidoAbertoMilli:pending.get(p.id)??0,custoUnitario:book.avgCost[p.id]??p.cost,embalagemMilli:p.unit==='kg'?1:1000}));
  },
  storeSummary: (db,from,to) => {
    const sales=loadSales(db,timestamp(from),timestamp(addDays(to,1))).filter(s=>s.status==='concluida');
    const days=new Map<string,{dia:string,totalCents:number,cupons:number}>();
    const items=new Map<string,{produto:string,qtdMilli:number,totalCents:number}>();
    const payments=new Map<string,number>();
    for(const s of sales){
      const day=localDate(Date.parse(s.at));const d=days.get(day)??{dia:day,totalCents:0,cupons:0};
      d.totalCents+=s.total;d.cupons++;days.set(day,d);
      for(const l of s.lines){const p=items.get(l.productId)??{produto:l.name,qtdMilli:0,totalCents:0};p.qtdMilli+=l.qtyMilli;p.totalCents+=l.gross;items.set(l.productId,p);}
      for(const p of s.payments)payments.set(p.method,(payments.get(p.method)??0)+p.amount);
    }
    return {periodo:{de:from,ate:to},vendasPorDia:[...days.values()].sort((a,b)=>a.dia.localeCompare(b.dia)),maisVendidos:[...items.values()].sort((a,b)=>b.totalCents-a.totalCents).slice(0,30),formasPagamento:[...payments].map(([forma,totalCents])=>({forma,totalCents})),sugestoesCompra:sugerirCompra(defaultPorts.purchaseInputs(db,28)).map(s=>({produto:s.name,sugeridoMilli:s.sugeridoMilli,urgencia:s.urgencia,motivo:s.motivo}))};
  }
};
