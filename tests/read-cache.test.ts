import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ReadCache,InvalidatedRead,observeCatalog,invalidateReads} from '../src/api/read-cache.ts';
test('cache compartilha leitura concorrente e expira por TTL',async()=>{let now=0,calls=0;const c=new ReadCache(10,()=>now);const load=async()=>++calls;assert.deepEqual(await Promise.all([c.get('a',load),c.get('a',load)]),[1,1]);assert.equal(await c.get('a',load),1);now=11;assert.equal(await c.get('a',load),2);});
function deferredNumber(){
  let resolve!:(value:number)=>void;
  let reject!:(error:Error)=>void;
  const promise=new Promise<number>((ok,fail)=>{resolve=ok;reject=fail;});
  return {promise,resolve,reject};
}
test('invalidação seletiva impede entrega antiga a todos os consumidores',async()=>{
  const c=new ReadCache();
  const pending=deferredNumber();
  const old=c.get('a',()=>pending.promise);
  const shared=c.get('a',async()=>99);
  await c.get('b',async()=>7);
  c.invalidate(k=>k==='a');
  assert.equal(await c.get('a',async()=>2),2);
  pending.resolve(1);
  await Promise.all([old,shared].map(read=>assert.rejects(read,InvalidatedRead)));
  assert.equal(await c.get('a',async()=>3),2);
  assert.equal(await c.get('b',async()=>8),7);
});
test('erro de sessão anterior não afeta a próxima leitura',async()=>{
  const c=new ReadCache();
  const pending=deferredNumber();
  const old=c.get('a',()=>pending.promise);
  await Promise.resolve();
  c.invalidate();
  assert.equal(await c.get('a',async()=>2),2);
  pending.reject(Error('offline'));
  await assert.rejects(old,InvalidatedRead);
  assert.equal(await c.get('a',async()=>3),2);
});
test('catálogo reage só a tópicos relevantes enquanto montado',()=>{
  let calls=0;
  const stop=observeCatalog(()=>calls++);
  invalidateReads(['estoque']);
  assert.equal(calls,0);
  invalidateReads(['produtos','precos']);
  invalidateReads('tudo');
  stop();
  invalidateReads(['precos']);
  assert.equal(calls,2);
});
test('erro não é armazenado',async()=>{const c=new ReadCache();await assert.rejects(c.get('a',async()=>{throw Error('offline')}));assert.equal(await c.get('a',async()=>1),1);});
