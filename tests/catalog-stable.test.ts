import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconcileCatalog,projectCatalog} from '../src/features/catalog/stable.ts';
const p={id:'a',code:'1',eans:['4006381333931'],name:'A',detail:'',category:'mercearia',price:100,cost:50,unit:'un' as const,minStock:0,active:true};
test('catálogo sem alteração mantém array e objetos; alteração de um SKU mantém os demais',()=>{const old=[p,{...p,id:'b',code:'2',eans:[]}];assert.equal(reconcileCatalog(old,structuredClone(old)),old);const before=projectCatalog(old);const next=reconcileCatalog(old,[{...p,price:200},{...old[1]}]);assert.notEqual(next[0],old[0]);assert.equal(next[1],old[1]);const after=projectCatalog(next);assert.notEqual(after[0],before[0]);assert.equal(after[1],before[1]);assert.equal(after[0].price,200);});
