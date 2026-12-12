import {useState} from 'react';
import {SugestaoCompra,type Sugestao} from '../diferenciais/SugestaoCompra.tsx';
import type {PurchaseBook} from '../purchases/purchases.ts';
import {Modal} from '../../components/Modal.tsx';
import {useResource,useRun,Form,Field,Status,str,cents,num,id} from './operation-ui.tsx';

export function SuggestionOrder(){
 const a=useResource<PurchaseBook>('/api/purchases');
 const r=useRun(a.reload);
 const [draft,setDraft]=useState<{id:string,items:Sugestao[]}|null>(null);
 const suppliers=a.value?.suppliers.filter(s=>s.active)??[];
 return <>
 <SugestaoCompra onCriarPedido={items=>{r.setMessage('');setDraft({id:id(),items});}}/>
 <Status r={r} error={a.error}/>
 {draft&&<Modal title="Conferir pedido de reposição" width={760} onClose={()=>{if(!r.busy)setDraft(null)}}>
 <p>Revise fornecedor, quantidades e custos. Será salvo somente um rascunho local, sem envio ao fornecedor ou lançamento financeiro.</p>
 {!suppliers.length&&<p role="status">Cadastre um fornecedor ativo na área de Compras antes de continuar.</p>}
 {draft.items.length>200?<p role="alert">Selecione até 200 itens por pedido.</p>:suppliers.length>0&&<Form r={r} action="Salvar rascunho" onSubmit={async d=>{
 const lines=draft.items.map((x,i)=>({sku:x.productId,name:x.name,qty:Math.round(num(d,'qty'+i)*1000),cost:cents(d,'cost'+i)}));
 const out=await r.run('purchase.save',{id:draft.id,supplierId:str(d,'supplier'),reference:'Reposição sugerida',firstDue:str(d,'due'),installments:1,lines});
 if(out)setDraft(null);
 }}>
 <label>Fornecedor<select name="supplier" required><option value="">Selecione</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <Field label="Vencimento previsto" name="due" type="date" required/>
 {draft.items.map((x,i)=><fieldset key={x.productId}><legend>{x.name}</legend><Field label="Quantidade" name={'qty'+i} value={x.sugeridoMilli/1000} required/><Field label="Custo unitário (R$)" name={'cost'+i} value={x.custoEstimado==null?'':(Math.round(x.custoEstimado*1000/x.sugeridoMilli)/100).toFixed(2)} required/></fieldset>)}
 </Form>}<Status r={r} error={a.error}/>
 </Modal>}
 </>;
}
