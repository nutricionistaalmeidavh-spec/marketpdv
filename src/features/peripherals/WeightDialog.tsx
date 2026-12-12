import {useState} from 'react';
import {Modal} from '../../components/Modal.tsx';
import {readSerialScale,serialAvailable,type ScaleOptions} from './serial.ts';
import type {Product} from '../../domain/types.ts';
import {formatBRL} from '../../domain/money.ts';
export function WeightDialog({product,onClose,onAdd}:{product:Product,onClose:()=>void,onAdd:(q:number)=>void}){
 const [weight,setWeight]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [options,setOptions]=useState<ScaleOptions>({protocol:'generica',baudRate:9600,divisor:1000,request:false});
 const grams=Math.round(Number(weight.replace(',','.'))*1000);
 return <Modal title={'Pesar '+product.name} onClose={()=>{if(!busy)onClose()}} footer={<button className="btn primary" disabled={busy||!Number.isSafeInteger(grams)||grams<=0||grams>1000000} onClick={()=>onAdd(grams/1000)}>Adicionar ao carrinho</button>}>
 <p>{formatBRL(product.price)} / kg</p><label>Peso (kg)<input aria-label="Peso (kg)" inputMode="decimal" value={weight} onChange={e=>setWeight(e.target.value)}/></label>
 <p>Leitura direta (opcional). Selecione a porta da balança e o protocolo configurado no equipamento.</p>
 <label>Protocolo<select value={options.protocol} onChange={e=>setOptions({...options,protocol:e.target.value as ScaleOptions['protocol']})}><option value="generica">Genérica</option><option value="toledo">Toledo</option><option value="filizola">Filizola</option></select></label>
 <label>Velocidade<select value={options.baudRate} onChange={e=>setOptions({...options,baudRate:Number(e.target.value)})}>{[1200,2400,4800,9600,19200,38400].map(n=><option key={n}>{n}</option>)}</select></label>
 <label>Divisor<select value={options.divisor} onChange={e=>setOptions({...options,divisor:Number(e.target.value) as ScaleOptions['divisor']})}>{[1,10,100,1000].map(n=><option key={n}>{n}</option>)}</select></label>
 <label><input type="checkbox" checked={options.request} onChange={e=>setOptions({...options,request:e.target.checked})}/> Solicitar peso (ENQ)</label>
 <button className="btn" disabled={busy||!serialAvailable()} onClick={async()=>{setBusy(true);setError('');try{setWeight(String((await readSerialScale(options))/1000));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>{busy?'Aguardando peso estável…':'Ler balança serial'}</button>
 {error&&<p role="alert">{error}</p>}</Modal>;
}
