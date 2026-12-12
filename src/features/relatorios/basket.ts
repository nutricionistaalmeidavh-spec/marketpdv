import {inPeriod,type Period} from './analise.ts';
import type {SaleRecord} from './tipos.ts';
/** Presença por cupom, não quantidade; exclui cancelamentos e itens integralmente devolvidos. */
export function basketAnalysis(sales:SaleRecord[],period:Period){
 const freq=new Map<string,{name:string,count:number}>(), baskets:string[][]=[];
 for(const s of inPeriod(sales,period)){
  if(s.status!=='concluida')continue;
  const net=new Map<string,{name:string,qty:number}>();
  for(const l of s.lines){const prev=net.get(l.productId);net.set(l.productId,{name:l.name,qty:(prev?.qty??0)+l.qtyMilli-(l.returnedQtyMilli??0)});}
  const ids=[...net].filter(([,v])=>v.qty>0).map(([id,v])=>{freq.set(id,{name:v.name,count:(freq.get(id)?.count??0)+1});return id;});
  if(ids.length)baskets.push(ids);
 }
 // Limite explícito de candidatos para custo previsível mesmo em catálogos grandes.
 const top=new Set([...freq].sort((a,b)=>b[1].count-a[1].count||a[0].localeCompare(b[0])).slice(0,50).map(([id])=>id));
 const pairs=new Map<string,{a:string,b:string,count:number}>();
 for(const basket of baskets){const ids=basket.filter(x=>top.has(x)).sort();for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++){const a=ids[i],b=ids[j],key=JSON.stringify([a,b]);const p=pairs.get(key);if(p)p.count++;else pairs.set(key,{a,b,count:1});}}
 return {receipts:baskets.length,candidates:top.size,rows:[...pairs.values()].filter(p=>p.count>=2).sort((a,b)=>b.count-a.count||a.a.localeCompare(b.a)||a.b.localeCompare(b.b)).slice(0,20).map(p=>({...p,aName:freq.get(p.a)!.name,bName:freq.get(p.b)!.name,support:p.count/baskets.length*100,lift:p.count*baskets.length/(freq.get(p.a)!.count*freq.get(p.b)!.count)}))};
}
