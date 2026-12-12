/** Conversão local de XLSX para o mesmo fluxo validado de prévia/importação CSV. */
import {CSV_COLUMNS} from './csv.ts';
const MAX_BYTES=4*1024*1024;
const escape=(v:string)=>/[;"\n\r]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;
export async function xlsxToProductCsv(buffer:ArrayBuffer):Promise<string>{
 if(!buffer.byteLength||buffer.byteLength>MAX_BYTES)throw Error('Planilha XLSX deve ter até 4 MB');
 const {default:ExcelJS}=await import('exceljs');
 const workbook=new ExcelJS.Workbook();
 await workbook.xlsx.load(buffer);
 const sheet=workbook.worksheets[0];
 if(!sheet||!sheet.rowCount)throw Error('Planilha vazia');
 if(sheet.rowCount>5001||sheet.columnCount>100)throw Error('Importe até 5.000 produtos e 100 colunas por planilha');
 const headers=Array.from({length:sheet.columnCount},(_,i)=>sheet.getRow(1).getCell(i+1).text.trim().toLowerCase());
 const supported=new Set<string>(CSV_COLUMNS);
 if(new Set(headers.filter(h=>supported.has(h))).size!==headers.filter(h=>supported.has(h)).length)throw Error('Colunas de produto duplicadas');
 const lines:string[]=[];
 for(let row=1;row<=sheet.rowCount;row++){
  const cells=headers.map((header,i)=>{
   const cell=sheet.getRow(row).getCell(i+1);
   if(row===1)return header;
   if(!supported.has(header))return '';
   if(cell.formula)throw Error('Linha '+row+': substitua fórmulas por valores antes de importar');
   if(cell.value==null)return '';
   if(typeof cell.value==='number'){
    if(!Number.isFinite(cell.value))throw Error('Linha '+row+': número inválido');
    if(['sku','codigo','eans'].includes(header)){
      if(!Number.isSafeInteger(cell.value)||cell.value<0)throw Error('Linha '+row+': código deve ser texto ou inteiro');
      const mask=cell.numFmt;
      return /^0+$/.test(mask)?String(cell.value).padStart(mask.length,'0'):String(cell.value);
    }
    return String(cell.value).replace('.',',');
   }
   if(typeof cell.value==='string'||typeof cell.value==='boolean')return String(cell.value);
   throw Error('Linha '+row+': tipo de célula não suportado em '+header);
  });
  if(cells.some(v=>v.trim()))lines.push(cells.map(escape).join(';'));
 }
 return lines.join('\n');
}
