import {test} from 'node:test';
import assert from 'node:assert/strict';
import {basketAnalysis} from '../../src/features/relatorios/basket.ts';
import type {SaleRecord,SaleLineRecord} from '../../src/features/relatorios/tipos.ts';
const line=(id:string,returnedQtyMilli=0):SaleLineRecord=>({productId:id,code:id,name:id,category:'x',unit:'un',qtyMilli:1000,gross:100,cost:50,returnedQtyMilli});
const sale=(id:string,lines:SaleLineRecord[],status:SaleRecord['status']='concluida'):SaleRecord=>({id,number:1,at:'2026-01-15T15:00:00Z',operator:'x',register:'x',customer:'',status,lines,discount:0,total:lines.length*100,payments:[]});
test('cesta conta cupom uma vez e ignora cancelamentos e devolução integral',()=>{
 const data=[sale('1',[line('a'),line('a'),line('b')]),sale('2',[line('a'),line('b')]),sale('3',[line('a'),line('b',1000)]),sale('4',[line('a'),line('b')],'cancelada')];
 const r=basketAnalysis(data,{from:'2026-01-01',to:'2026-01-31'});
 assert.equal(r.receipts,3);assert.equal(r.rows.length,1);assert.equal(r.rows[0].count,2);assert.equal(r.rows[0].lift,1);
});
