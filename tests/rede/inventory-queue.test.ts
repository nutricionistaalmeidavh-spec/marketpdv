import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createInventoryQueue} from '../../src/features/rede/movel/inventory-queue.ts';
test('P17: fila guarda antes do envio, serializa reenvios e mantém ordem após perda de conexão',async()=>{
 let stored:string|null=null;
 const storage={getItem:()=>stored,setItem:(_k:string,v:string)=>{stored=v;}};
 const sent:string[]=[];let offline=true;
 const send=async(p:{commandId:string})=>{assert.ok(JSON.parse(stored!).some((x:{commandId:string})=>x.commandId===p.commandId));if(offline)throw Error('offline');sent.push(p.commandId);};
 const create=()=>createInventoryQueue(storage,'fila',send,e=>e instanceof Error&&e.message==='offline');
 const q=create();const p={commandId:'first',action:'inventario.contar',data:{mode:'somar'}};
 q.push(p);q.push(p);q.push({commandId:'second',action:'inventario.contar',data:{mode:'definir'}});
 assert.equal(await q.flush(),0);assert.equal(q.all().length,2);
 const restored=create();offline=false;
 const a=restored.flush(),b=restored.flush();assert.equal(a,b);
 assert.equal(await a,2);assert.deepEqual(sent,['first','second']);assert.deepEqual(restored.all(),[]);
});
test('P17: uma contagem rejeitada permanece na fila e não ultrapassa as posteriores',async()=>{
 let stored:string|null=null;const sent:string[]=[];
 const q=createInventoryQueue({getItem:()=>stored,setItem:(_k,v)=>{stored=v;}},'fila',async p=>{sent.push(p.commandId);throw Error('conflito');},()=>false);
 q.push({commandId:'first',action:'inventario.contar',data:{}});q.push({commandId:'second',action:'inventario.contar',data:{}});
 await assert.rejects(q.flush(),/conflito/);assert.deepEqual(sent,['first']);assert.equal(q.all().length,2);
});
