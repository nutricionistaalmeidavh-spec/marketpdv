import {useState} from 'react';
import {formatBRL} from '../../domain/money.ts';
import type {CatalogProduct} from '../catalog/products.ts';
import type {PromoKind,PromoRule} from '../promotions/promotions.ts';
import {Section} from './ui.tsx';
import {Form,Field,Status,useResource,useRun,id,str,num,milli,cents} from './operation-ui.tsx';

export function Promotions(){
 const a=useResource<{promotions:PromoRule[]}>('/api/promotions'),p=useResource<{products:CatalogProduct[]}>('/api/products'),r=useRun(a.reload);
 const [draft,setDraft]=useState<string>(id),[kind,setKind]=useState<PromoKind>('quantidade'),[count,setCount]=useState(2),[edit,setEdit]=useState<PromoRule|null>(null);
 const products=p.value?.products??[];
 const reset=()=>{setEdit(null);setDraft(id());setKind('quantidade');setCount(2);};
 return <><Section title="Promoções e combos"><Form key={draft} r={r} onSubmit={async d=>{
 const items=Array.from({length:kind==='kit'?count:1},(_,i)=>({sku:str(d,'sku'+i),qty:kind==='peso'?milli(d,'qty'+i):num(d,'qty'+i)}));
 if(await r.run('promotion.save',{...edit,id:draft,name:str(d,'name'),kind,items,price:cents(d,'price'),active:edit?.active??true,from:str(d,'from')||undefined,until:str(d,'until')||undefined})){reset();}
 }}><Field label="Nome da promoção" name="name" value={edit?.name} required/>
 <label>Tipo<select aria-label="Tipo" value={kind} onChange={e=>setKind(e.target.value as PromoKind)}><option value="quantidade">Quantidade</option><option value="peso">Peso (kg)</option><option value="kit">Combo / kit</option></select></label>
 {Array.from({length:kind==='kit'?count:1},(_,i)=><div key={kind+':'+i}><label>Produto {i+1}<select aria-label={'Produto '+(i+1)} name={'sku'+i} defaultValue={edit?.kind===kind?edit.items[i]?.sku??'':''} required><option value="">Selecione</option>{products.filter(x=>x.active&&x.unit===(kind==='peso'?'kg':'un')).map(x=><option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</select></label><Field label={'Quantidade '+(i+1)} name={'qty'+i} type="number" value={edit?.kind===kind&&edit.items[i]?edit.items[i].qty/(kind==='peso'?1000:1):kind==='quantidade'?2:1} required/></div>)}
 {kind==='kit'&&<div className="g-actions"><button type="button" className="btn" disabled={count>=10} onClick={()=>setCount(c=>c+1)}>Adicionar produto ao combo</button><button type="button" className="btn" disabled={count<=2} onClick={()=>setCount(c=>c-1)}>Remover último produto</button></div>}
 <Field label="Preço promocional (R$)" name="price" value={edit?edit.price/100:''} required/><Field label="Início" name="from" type="date" value={edit?.from}/><Field label="Fim" name="until" type="date" value={edit?.until}/>
 {edit&&<button type="button" className="btn" onClick={reset}>Cancelar edição</button>}</Form></Section><Section title="Promoções cadastradas">{a.value?.promotions.map(x=><div key={x.id}><strong>{x.name}</strong> · {formatBRL(x.price)} · {x.active?'Ativa':'Inativa'}<p>{x.items.map(i=>((products.find(p=>p.id===i.sku)?.name??i.sku)+' × '+(x.kind==='peso'?i.qty/1000:i.qty))).join(' + ')}</p><button className="btn" disabled={r.busy} onClick={()=>{setEdit(x);setDraft(x.id);setKind(x.kind);setCount(x.kind==='kit'?x.items.length:2);}}>Editar promoção</button> <button className="btn" disabled={r.busy} onClick={()=>void r.run('promotion.save',{...x,active:!x.active})}>{x.active?'Desativar':'Ativar'}</button></div>)}<Status r={r} error={a.error||p.error}/></Section></>;
}
