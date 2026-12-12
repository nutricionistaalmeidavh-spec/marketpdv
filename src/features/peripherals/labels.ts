import {isValidGtin} from '../catalog/barcode.ts';
const L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const G=['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
const P=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
const R=L.map(x=>x.replace(/[01]/g,c=>c==='0'?'1':'0'));
export function barcodeBits(code:string):string|null{
 if(!isValidGtin(code))return null;if(code.length===12)code='0'+code;
 if(code.length===8)return '101'+[...code.slice(0,4)].map(c=>L[+c]).join('')+'01010'+[...code.slice(4)].map(c=>R[+c]).join('')+'101';
 if(code.length!==13)return null;
 return '101'+[...code.slice(1,7)].map((c,i)=>(P[+code[0]][i]==='L'?L:G)[+c]).join('')+'01010'+[...code.slice(7)].map(c=>R[+c]).join('')+'101';
}
