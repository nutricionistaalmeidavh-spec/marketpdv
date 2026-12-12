import {Section} from './ui.tsx';
import {Form,Field,Status,useResource,useRun,str,num} from './operation-ui.tsx';
type Terms={name:string;creditBps:number;debitBps:number;creditDays:number;debitDays:number};
export function CardTermsSettings(){
 const a=useResource<{terms:Terms|null}>('/api/card/terms'),r=useRun(a.reload),t=a.value?.terms;
 return <Section title="Adquirente e previsão de cartão">
 <p>Taxas estimadas absorvidas pela loja, sem repasse ao consumidor. Uma adquirente ativa por vez. Alterações valem somente para novas vendas; não substituem extrato bancário ou confirmação do terminal.</p>
 <Form key={JSON.stringify(t)} r={r} onSubmit={d=>r.run('card.configure',{name:str(d,'name'),creditBps:Math.round(num(d,'credit')*100),debitBps:Math.round(num(d,'debit')*100),creditDays:num(d,'creditDays'),debitDays:num(d,'debitDays')})}>
 <Field label="Nome da adquirente" name="name" value={t?.name} required/>
 <Field label="Crédito (%)" name="credit" value={(t?.creditBps??0)/100} required/>
 <Field label="Débito (%)" name="debit" value={(t?.debitBps??0)/100} required/>
 <Field label="Dias até 1ª parcela" name="creditDays" value={t?.creditDays??30} required/>
 <Field label="Dias até débito" name="debitDays" value={t?.debitDays??1} required/>
 </Form><Status r={r} error={a.error}/>
 </Section>;
}
