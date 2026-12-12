import {inPeriod,type Period,type ProductRow} from './analise.ts';
import type {SaleRecord} from './tipos.ts';
export type RankMetric='revenue'|'margin'|'volume';
export function rankProducts(products:ProductRow[],metric:RankMetric){
 const value=(p:ProductRow)=>metric==='volume'?p.qtyMilli:metric==='margin'?p.margin:p.revenue;
 const ordered=products.map(p=>({p,value:value(p)})).sort((a,b)=>(b.value??-Infinity)-(a.value??-Infinity)||a.p.productId.localeCompare(b.p.productId));
 const total=ordered.reduce((n,p)=>n+Math.max(0,p.value??0),0);let accumulated=0;
 return ordered.map(({p,value})=>{const share=value!==null&&total?Math.max(0,value)/total*100:0;const className=value==null||value<=0||!total?'—':accumulated/total<.8?'A':accumulated/total<.95?'B':'C';accumulated+=Math.max(0,value??0);return {...p,value,class:className,metricShare:share};});
}
export function customerProfiles(sales:SaleRecord[],period:Period){
 const map=new Map<string,{id:string,name:string,count:number,total:number,first:string,last:string}>();
 for(const s of inPeriod(sales,period)){if(!s.customerId||s.status!=='concluida'||s.total-(s.returned??0)<=0)continue;const p=map.get(s.customerId)??{id:s.customerId,name:s.customer,count:0,total:0,first:s.at,last:s.at};p.count++;p.total+=s.total-(s.returned??0);if(s.at<p.first)p.first=s.at;if(s.at>=p.last){p.last=s.at;p.name=s.customer;}map.set(p.id,p);}
 return [...map.values()].sort((a,b)=>b.total-a.total||a.id.localeCompare(b.id)).map(p=>({...p,ticket:Math.round(p.total/p.count),recurrenceDays:p.count>1?Math.round((Date.parse(p.last)-Date.parse(p.first))/86400000/(p.count-1)):null}));
}
