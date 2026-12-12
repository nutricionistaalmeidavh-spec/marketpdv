import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {freshDb,makeUser,cmd} from './helpers.ts';
import {executeCommand} from '../../server/commands.ts';
import {createCheckoutPix,pollCheckoutPix} from '../../server/modules/pagamentos/checkout-pix.ts';
import type {GatewayCharge,PixGateway} from '../../server/modules/pagamentos/pix-dinamico.ts';
import {createPoint,pollPoint,type Http} from '../../server/modules/pagamentos/point.ts';
import {parseBRL} from '../../src/domain/money.ts';

test('P16: Pix pago não regride com resposta de expiração/removal atrasada',async()=>{
 const db=freshDb();
 try{
  const user=makeUser(db,'admin','admin');
  executeCommand(db,user,cmd('pagamentos.configurar',{pix:{type:'email',key:'loja@example.com',name:'Mercado',city:'Uberaba'},pixDinamico:{baseUrl:'https://psp.example',clientId:'id',clientSecret:'secret',cert:'cert',key:'key'}}));
  const id=randomUUID();let txid='';
  let resolveOld!:(g:GatewayCharge)=>void;
  const old=new Promise<GatewayCharge>(r=>{resolveOld=r;});
  const location='psp.example/qr/abc';
  const gw:PixGateway={name:'teste',async create(i){txid=i.txid;return {txid,status:'ATIVA',location};},get:()=>old};
  await createCheckoutPix(db,user.id,id,1000,gw);
  const pending=pollCheckoutPix(db,user.id,id,gw);
  const paid=await pollCheckoutPix(db,user.id,id,{...gw,async get(){return {txid,status:'CONCLUIDA',location,paidCents:1000,endToEndId:'E123'};}});
  assert.equal(paid.status,'pago');
  resolveOld({txid,status:'REMOVIDA_PELO_PSP',location});
  assert.equal((await pending).status,'pago');
  assert.equal(db.prepare('SELECT end_to_end FROM checkout_pix WHERE id=?').get(id)?.end_to_end,'E123');
 }finally{db.close();}
});

test('P16: Point confirmado não regride com resposta pendente atrasada',async()=>{
 const db=freshDb();
 try{
  const user=makeUser(db,'admin','admin');
  const terminal='NEWLAND_N950__ABC123';
  executeCommand(db,user,cmd('point.configure',{enabled:true,terminal,token:'TEST-TOKEN-0123456789'}));
  const id=randomUUID();
  const order=(processed:boolean)=>({id:'ORD123',external_reference:id,status:processed?'processed':'created',config:{point:{terminal_id:terminal}},transactions:{payments:[{id:'PAY123',amount:'10.00',paid_amount:'10.00',status:processed?'processed':'created',status_detail:processed?'accredited':'created',payment_method:{type:'debit_card',installments:1}}]}});
  await createPoint(db,user.id,{id,amountCents:1000,method:'debito',installments:1},async()=>order(false));
  let resolveOld!:(o:Awaited<ReturnType<Http>>)=>void;
  const old=new Promise<Awaited<ReturnType<Http>>>(r=>{resolveOld=r;});
  const pending=pollPoint(db,user.id,id,()=>old);
  assert.equal((await pollPoint(db,user.id,id,async()=>order(true))).status,'processed');
  resolveOld(order(false));
  assert.equal((await pending).status,'processed');
 }finally{db.close();}
});

test('P16: entrada monetária rejeita agrupamento inválido e overflow',()=>{
 assert.equal(parseBRL('12.50'),null);
 assert.equal(parseBRL('1..234'),null);
 assert.equal(parseBRL('99999999999999999999999,99'),null);
 assert.equal(parseBRL('R$ 1.234,56'),123456);
 assert.equal(parseBRL('0,29'),29);
});
