import {test} from 'node:test';import assert from 'node:assert/strict';
import {frameReader} from '../../src/features/peripherals/serial.ts';
import {barcodeBits} from '../../src/features/peripherals/labels.ts';
test('quadros fragmentados: duas leituras estáveis antes de aceitar peso',()=>{const hits:number[]=[];const read=frameReader({protocol:'generica',baudRate:9600,divisor:1000,request:false},f=>hits.push(f.grams));read('0.');read('500 kg\r');assert.deepEqual(hits,[]);read('0.500 kg\r');assert.deepEqual(hits,[500]);});
test('etiqueta EAN13 possui 95 módulos e guardas válidos; código inválido não gera barras',()=>{const b=barcodeBits('4006381333931');assert.equal(b?.length,95);assert.equal(b?.slice(0,3),'101');assert.equal(b?.slice(45,50),'01010');assert.equal(b?.slice(-3),'101');assert.equal(barcodeBits('4006381333932'),null);});
