import {useState} from 'react';
import {Section,Empty} from './ui.tsx';
import {useResource,useRun,Status} from './operation-ui.tsx';
import {formatBRL} from '../../domain/money.ts';
import {localDate,addDays} from '../shared/rules.ts';
type Candidate={saleId:string;number:number;line:number;installment:number;of:number;acquirer:string;due:string;expected:number};
type Data={candidates:Candidate[];total:number;deposits:{id:string;date:string;description:string;amount:number}[];reconciled:{bank_entry_id:string;acquirer:string;expected:number;actual:number;count:number;reason:string;review:number}[]};
const key=(r:Candidate)=>JSON.stringify([r.saleId,r.line,r.installment]);
export function CardPayouts({onDone}:{onDone:()=>Promise<void>}){
 const [from,setFrom]=useState(()=>addDays(localDate(Date.now()),-30)),[to,setTo]=useState(()=>addDays(localDate(Date.now()),30)),[entry,setEntry]=useState(''),[acquirer,setAcquirer]=useState(''),[chosen,setChosen]=useState<string[]>([]),[reason,setReason]=useState('');
 const a=useResource<Data>('/api/card/payouts?from='+encodeURIComponent(from)+'&to='+encodeURIComponent(to));
 const r=useRun(async()=>{await a.reload();await onDone();});
 const selected=a.value?.candidates.filter(x=>chosen.includes(key(x)))??[];
 const deposit=a.value?.deposits.find(x=>x.id===entry),expected=selected.reduce((n,x)=>n+x.expected,0);
 return <Section title="Conciliação de repasses de cartão" className="span-3">
 <p>Associe um crédito real do extrato OFX a parcelas de uma adquirente. Previsões sem taxas cadastradas, vendas canceladas ou com devolução exigem revisão manual.</p>
 <div className="op-form"><label>Vencimento de<input type="date" value={from} onChange={e=>{setFrom(e.target.value);setChosen([])}}/></label><label>Até<input type="date" value={to} onChange={e=>{setTo(e.target.value);setChosen([])}}/></label><label>Adquirente<select value={acquirer} onChange={e=>{setAcquirer(e.target.value);setChosen([])}}><option value="">Selecione</option>{[...new Set(a.value?.candidates.map(x=>x.acquirer)??[])].map(x=><option key={x}>{x}</option>)}</select></label><label>Depósito OFX<select value={entry} onChange={e=>setEntry(e.target.value)}><option value="">Selecione</option>{a.value?.deposits.map(x=><option value={x.id} key={x.id}>{x.date} · {x.description} · {formatBRL(x.amount)}</option>)}</select></label></div>
 {(a.value?.total??0)>500&&<p>Mostrando 500 parcelas; reduza o período para consultar as demais.</p>}
 {acquirer&&<div className="op-table"><table><thead><tr><th>Selecionar</th><th>Venda</th><th>Parcela</th><th>Vencimento</th><th>Previsto</th></tr></thead><tbody>{a.value?.candidates.filter(x=>x.acquirer===acquirer).map(x=><tr key={key(x)}><td><input aria-label={'Selecionar venda '+x.number+' parcela '+x.installment} type="checkbox" checked={chosen.includes(key(x))} onChange={e=>setChosen(old=>e.target.checked?[...old,key(x)]:old.filter(k=>k!==key(x)))}/></td><td>{x.number}</td><td>{x.installment}/{x.of}</td><td>{x.due}</td><td>{formatBRL(x.expected)}</td></tr>)}</tbody></table></div>}
 <p>Previsto: {formatBRL(expected)} · Extrato: {formatBRL(deposit?.amount??0)} · Diferença: {formatBRL((deposit?.amount??0)-expected)}</p>
 {deposit&&deposit.amount!==expected&&<label>Motivo da diferença<input value={reason} onChange={e=>setReason(e.target.value)}/></label>}
 <button className="btn primary" disabled={r.busy||!deposit||!selected.length||deposit.amount!==expected&&reason.trim().length<5} onClick={()=>void (async()=>{if(await r.run('finance.cardPayout',{entryId:entry,allocations:selected.map(({saleId,line,installment})=>({saleId,line,installment})),reason})){setChosen([]);setEntry('');setReason('');}})()}>Confirmar repasse</button><Status r={r} error={a.error}/>
 <h3>Repasses conciliados</h3>{a.value?.reconciled.length?<div className="op-table"><table><thead><tr><th>Adquirente</th><th>Parcelas</th><th>Previsto</th><th>Real</th><th>Motivo / revisão</th></tr></thead><tbody>{a.value.reconciled.map(x=><tr key={x.bank_entry_id}><td>{x.acquirer}</td><td>{x.count}</td><td>{formatBRL(x.expected)}</td><td>{formatBRL(x.actual)}</td><td>{x.reason}{x.review?' · Revisar devolução/cancelamento posterior':''}</td></tr>)}</tbody></table></div>:<Empty>Nenhum repasse conciliado.</Empty>}
 </Section>;
}
