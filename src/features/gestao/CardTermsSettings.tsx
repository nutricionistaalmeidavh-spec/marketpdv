import {useState} from 'react';
import {Section} from './ui.tsx';
import {Form,Field,Status,useResource,useRun,str,num} from './operation-ui.tsx';
type Terms={name:string;creditBps:number;debitBps:number;creditDays:number;debitDays:number};
export function CardTermsSettings(){
 const a=useResource<{terms:Terms|null,acquirers:Terms[]}>('/api/card/terms'),r=useRun(a.reload),[selected,setSelected]=useState<string|null>(null),t=selected===null?a.value?.terms:a.value?.acquirers.find(x=>x.name===selected);
 return <Section title="Adquirente e previsão de cartão">
 <p>Taxas estimadas absorvidas pela loja, sem repasse ao consumidor. Cadastre várias adquirentes e escolha a usada no caixa. Salvar também define a padrão. Para o Point integrado, cadastre a adquirente com o nome Mercado Pago. Alterações valem somente para novas vendas; não substituem extrato bancário ou confirmação do terminal.</p>
 <div className="g-actions"><button className="btn" onClick={()=>setSelected('')}>Nova adquirente</button>{a.value?.acquirers.map(x=><button className="btn" key={x.name} onClick={()=>setSelected(x.name)}>{x.name}</button>)}</div><Form key={JSON.stringify(t)} r={r} onSubmit={d=>r.run('card.configure',{name:str(d,'name'),creditBps:Math.round(num(d,'credit')*100),debitBps:Math.round(num(d,'debit')*100),creditDays:num(d,'creditDays'),debitDays:num(d,'debitDays')})}>
 <Field label="Nome da adquirente" name="name" value={t?.name} required/>
 <Field label="Crédito (%)" name="credit" value={(t?.creditBps??0)/100} required/>
 <Field label="Débito (%)" name="debit" value={(t?.debitBps??0)/100} required/>
 <Field label="Dias até 1ª parcela" name="creditDays" value={t?.creditDays??30} required/>
 <Field label="Dias até débito" name="debitDays" value={t?.debitDays??1} required/>
 </Form><Status r={r} error={a.error}/>
 </Section>;
}
