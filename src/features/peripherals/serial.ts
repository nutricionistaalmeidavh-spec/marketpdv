import {parseScaleFrame,stableCapture,REQUEST_WEIGHT,type ScaleProtocol,type ScaleFrame} from './scale.ts';
export interface ScaleOptions {protocol:ScaleProtocol;baudRate:number;divisor:1|10|100|1000;request:boolean}
interface SerialPort {open(options:{baudRate:number;dataBits:8;stopBits:1;parity:'none'}):Promise<void>;readable:ReadableStream<Uint8Array>|null;writable:WritableStream<Uint8Array>|null;close():Promise<void>}
export const serialAvailable=()=>!!(navigator as Navigator & {serial?:unknown}).serial;
export function frameReader(options:ScaleOptions,onStable:(f:ScaleFrame)=>void){
 let buffer='';const capture=stableCapture();
 return (chunk:string)=>{
  buffer+=chunk;if(buffer.length>1024){buffer='';capture(null);return;}
  const frames=buffer.split(/[\r\n\x03]+/);buffer=frames.pop()??'';
  for(const raw of frames){if(!raw.trim())continue;try{const stable=capture(parseScaleFrame(raw,options.protocol,options.divisor));if(stable)onStable(stable);}catch{capture(null);}}
 };
}
export async function readSerialScale(options:ScaleOptions):Promise<number>{
 const serial=(navigator as Navigator & {serial?:{requestPort():Promise<SerialPort>}}).serial;
 if(!serial)throw Error('Leitura serial exige Chromium/Electron com Web Serial disponível');
 const port=await serial.requestPort();await port.open({baudRate:options.baudRate,dataBits:8,stopBits:1,parity:'none'});
 const reader=port.readable?.getReader();if(!reader){await port.close();throw Error('Porta sem leitura');}
 const decoder=new TextDecoder();let timer:ReturnType<typeof setTimeout>|undefined,interval:ReturnType<typeof setInterval>|undefined;
 try{return await new Promise<number>((resolve,reject)=>{
  const parse=frameReader(options,f=>resolve(f.grams));
  timer=setTimeout(()=>reject(Error('Peso estável não recebido em 10 segundos')),10000);
  const request=async()=>{if(!port.writable||port.writable.locked)return;const w=port.writable.getWriter();try{await w.write(REQUEST_WEIGHT);}catch(e){reject(e);}finally{w.releaseLock();}};
  if(options.request){void request();interval=setInterval(()=>void request(),400);}
  void (async()=>{try{while(true){const r=await reader.read();if(r.done){reject(Error('Balança desconectada'));break;}parse(decoder.decode(r.value,{stream:true}));}}catch(e){reject(e);}})();
 });}finally{clearTimeout(timer);clearInterval(interval);await reader.cancel().catch(()=>{});reader.releaseLock();await port.close().catch(()=>{});}
}
