import {useState,useEffect} from 'react';
import {api} from '../../api/client.ts';
import {formatBRL} from '../../domain/money.ts';
type Status={id:string,amountCents:number,method:'credito'|'debito',installments:number,status:string,orderId:string|null};
export function PointPayment({id,amount,method,installments,onApproved}:{id:string,amount:number,method:'credito'|'debito',installments:number,onApproved:(r:Status)=>void}){
 const [r,setR]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const receive=(x:Status)=>{setR(x);setError('');if(x.status==='processed')onApproved(x);};
 const start=async()=>{setBusy(true);try{receive(await api.post('/api/point/start',{id,amountCents:amount,method,installments}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const poll=async()=>{try{receive(await api.get('/api/point/status?id='+encodeURIComponent(id)));}catch(e){setError((e as Error).message);}};
 useEffect(()=>{if(!r||!['created','at_terminal','iniciando'].includes(r.status))return;const t=setInterval(()=>void poll(),3000);return()=>clearInterval(t)},[r?.status,id]);
 return <section className="pn-card"><h3>Mercado Pago Point (opcional)</h3><p>{formatBRL(amount)} · {method}</p>{r?<p role="status">Point: {r.status} {r.orderId}</p>:<button className="btn" disabled={busy} onClick={()=>void start()}>Enviar cobrança à maquininha</button>}
 {(r||error)&&<button className="btn" disabled={busy} onClick={()=>void (r?poll():start())}>Consultar / repetir mesma cobrança</button>}
 {r&&['created','at_terminal'].includes(r.status)&&<button className="btn" onClick={async()=>{try{receive(await api.post('/api/point/cancel',{id}));}catch(e){setError((e as Error).message);}}}>Solicitar cancelamento</button>}
 {r?.status==='action_required'&&<p role="alert">Confira o terminal e o extrato. Não inicie outra cobrança enquanto o pagamento estiver indefinido.</p>}
 {error&&<p role="alert">{error}</p>}</section>
}
