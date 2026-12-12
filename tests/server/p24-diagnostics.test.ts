import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freshDb,makeUser,PASS,startServer} from './helpers.ts';
test('diagnóstico é agregado, autenticado e restrito ao perfil settings',async()=>{
 const db=freshDb();makeUser(db,'admin-diag','admin');makeUser(db,'caixa-diag','cashier');
 const s=await startServer(db);
 try{
  assert.equal((await s.client().get('/api/diagnostico')).status,401);
  const cashier=s.client();assert.equal((await cashier.post('/api/auth/login',{username:'caixa-diag',password:PASS})).status,200);assert.equal((await cashier.get('/api/diagnostico')).status,403);
  const admin=s.client();assert.equal((await admin.post('/api/auth/login',{username:'admin-diag',password:PASS})).status,200);
  const r=await admin.get('/api/diagnostico');assert.equal(r.status,200);assert.equal(r.body.database.integrity,true);assert.equal(r.body.operations.openShifts,0);assert.deepEqual(Object.keys(r.body).sort(),['at','database','format','operations']);assert.ok(!JSON.stringify(r.body).includes('admin-diag'));
 }finally{await s.close();db.close();}
});
