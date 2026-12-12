import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freshDb,makeUser,cmd} from './helpers.ts';
import {executeCommand} from '../../server/commands.ts';
test('P18: inventário não aceita SKU inexistente, fora do escopo ou unidade fracionada',()=>{
 const db=freshDb();try{
  const user=makeUser(db,'admin','admin');
  const run=(action:string,data:unknown)=>executeCommand(db,user,cmd(action,data)).result;
  run('product.save',{id:'p',code:'1',eans:[],name:'Arroz',detail:'',category:'mercearia',price:1000,cost:500,unit:'un',minStock:0,active:true});
  const session=run('inventario.abrir',{kind:'inventario',category:'mercearia'}) as {id:string};
  const count=(productId:string,qtyMilli:number,sessionId=session.id)=>run('inventario.contar',{sessionId,productId,qtyMilli,mode:'somar'});
  assert.throws(()=>count('inexistente',1000),/Produto inexistente/);
  assert.throws(()=>count('p',500),/fracionária/);
  const other=run('inventario.abrir',{kind:'inventario',category:'outra'}) as {id:string};
  assert.throws(()=>count('p',1000,other.id),/categoria/);
  count('p',1000);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM inventory_counts').get()?.n,1);
 }finally{db.close();}
});
