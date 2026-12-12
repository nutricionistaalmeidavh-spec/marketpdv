// Cache em memória, somente leituras não críticas. Uma invalidação invalida também respostas em voo.
type Entry={expires:number,value?:unknown,pending?:Promise<unknown>};
export class ReadCache{
  private entries=new Map<string,Entry>();
  private ttl:number;private now:()=>number;private limit:number;
  constructor(ttl=15000,now=Date.now,limit=32){this.ttl=ttl;this.now=now;this.limit=limit;}
  get<T>(key:string,load:()=>Promise<T>):Promise<T>{
    const old=this.entries.get(key);
    if(old?.pending)return old.pending as Promise<T>;
    if(old&&old.expires>this.now())return Promise.resolve(old.value as T);
    if(this.entries.size>=this.limit&&!old)this.entries.delete(this.entries.keys().next().value!);
    const entry:Entry={expires:0};
    const pending=Promise.resolve().then(load).then(value=>{if(this.entries.get(key)===entry){entry.value=value;entry.expires=this.now()+this.ttl;entry.pending=undefined;}return value;},error=>{if(this.entries.get(key)===entry)this.entries.delete(key);throw error;});
    entry.pending=pending;this.entries.set(key,entry);return pending;
  }
  invalidate(match:(key:string)=>boolean=()=>true){for(const key of this.entries.keys())if(match(key))this.entries.delete(key);}
}
export const cachedReads=new ReadCache();
export const CACHE_PATHS=new Set(['/api/products','/api/promotions']);
export function invalidateReads(topics:readonly string[]|'tudo'){
  if(topics==='tudo'){cachedReads.invalidate();return;}
  if(topics.includes('produtos')||topics.includes('precos'))cachedReads.invalidate(k=>CACHE_PATHS.has(k));
}
