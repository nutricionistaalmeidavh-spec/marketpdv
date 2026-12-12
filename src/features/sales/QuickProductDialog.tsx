import {useState} from 'react';
import {Modal} from '../../components/Modal.tsx';
import {Form,Field,Status,useRun,id,str,cents} from '../gestao/operation-ui.tsx';
export function QuickProductDialog({onClose,onSaved}:{onClose:()=>void;onSaved:()=>void}){
 const [sku]=useState(id),r=useRun();
 return <Modal title="Cadastro rápido de produto" width={520} onClose={()=>{if(!r.busy)onClose()}}><p>Cadastre o item sem sair do caixa. O estoque inicial permanece zerado; registre a entrada separadamente.</p><Form r={r} action="Cadastrar produto" onSubmit={async d=>{
 const result=await r.run('product.save',{id:sku,name:str(d,'name'),code:str(d,'code'),eans:str(d,'ean')?[str(d,'ean')]:[],category:str(d,'category'),detail:'',price:cents(d,'price'),cost:cents(d,'cost'),unit:str(d,'unit'),minStock:0,active:true,tracksLots:false,parentId:null});
 if(result)onSaved();
 }}><Field label="Nome do produto" name="name" required/><Field label="Código / PLU" name="code" required/><Field label="EAN" name="ean"/><Field label="Categoria" name="category" required/><Field label="Preço (R$)" name="price" required/><Field label="Custo (R$)" name="cost" required/><label>Unidade<select name="unit"><option value="un">Unidade</option><option value="kg">kg</option></select></label></Form><Status r={r}/></Modal>;
}
