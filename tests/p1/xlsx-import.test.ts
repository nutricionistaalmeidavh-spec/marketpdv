import {test} from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {xlsxToProductCsv} from '../../src/features/catalog/xlsx.ts';
import {previewImport} from '../../src/features/catalog/csv.ts';
test('P19: XLSX entra no mesmo fluxo CSV com moeda e códigos preservados',async()=>{
 const wb=new ExcelJS.Workbook();const ws=wb.addWorksheet('Produtos');
 ws.addRow(['codigo','nome','categoria','preco','custo','eans']);
 const r=ws.addRow([123,'Arroz; 5 kg','Mercearia',12.5,8.99,'0123456789012']);r.getCell(1).numFmt='00000';
 const csv=await xlsxToProductCsv(await wb.xlsx.writeBuffer());
 const preview=previewImport(csv,[]);assert.equal(preview.length,1);assert.equal(preview[0].error,undefined);
 assert.equal(preview[0].product?.code,'00123');assert.equal(preview[0].product?.price,1250);assert.equal(preview[0].product?.cost,899);assert.deepEqual(preview[0].product?.eans,['0123456789012']);
});
test('P19: fórmula não vira preço silenciosamente',async()=>{
 const wb=new ExcelJS.Workbook();const ws=wb.addWorksheet('Produtos');ws.addRow(['codigo','nome','categoria','preco']);ws.addRow(['A','Arroz','Mercearia',{formula:'1+2',result:3}]);
 await assert.rejects(xlsxToProductCsv(await wb.xlsx.writeBuffer()),/fórmulas/);
});
