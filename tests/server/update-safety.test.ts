import {test} from 'node:test';import assert from 'node:assert/strict';
import {freshDb,makeUser,startServer,openCash} from './helpers.ts';
test('atualização não é liberada com turno aberto',async()=>{const db=freshDb();const u=makeUser(db,'admin','admin');const s=await startServer(db);try{const c=s.client();assert.equal((await c.get('/api/update/readiness')).body.ready,true);openCash(db,u,100);assert.equal((await c.get('/api/update/readiness')).body.ready,false);}finally{await s.close();db.close();}});
