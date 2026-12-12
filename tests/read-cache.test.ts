import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ReadCache} from '../src/api/read-cache.ts';
test('cache compartilha leitura concorrente e expira por TTL',async()=>{let now=0,calls=0;const c=new ReadCache(10,()=>now);const load=async()=>++calls;assert.deepEqual(await Promise.all([c.get('a',load),c.get('a',load)]),[1,1]);assert.equal(await c.get('a',load),1);now=11;assert.equal(await c.get('a',load),2);});
test('invalidação seletiva não repovoa cache com resposta velha',async()=>{const c=new ReadCache();let resolve!:(x:number)=>void;const old=c.get('a',()=>new Promise<number>(r=>{resolve=r}));await Promise.resolve();await c.get('b',async()=>7);c.invalidate(k=>k==='a');assert.equal(await c.get('a',async()=>2),2);resolve(1);await old;assert.equal(await c.get('a',async()=>3),2);assert.equal(await c.get('b',async()=>8),7);});
test('erro não é armazenado',async()=>{const c=new ReadCache();await assert.rejects(c.get('a',async()=>{throw Error('offline')}));assert.equal(await c.get('a',async()=>1),1);});
