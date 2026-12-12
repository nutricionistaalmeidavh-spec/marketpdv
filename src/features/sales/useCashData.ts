import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {CATEGORIES as DEMO_CATEGORIES,PRODUCTS as DEMO_PRODUCTS} from '../../data/catalog.ts';
import {api,ApiError,isLanCash,lanToken} from '../../api/client.ts';
import {invalidateReads} from '../../api/read-cache.ts';
import {connectRealtime,type Topic} from '../rede/realtime-client.ts';
import type {Product} from '../../domain/types.ts';
import type {CatalogProduct} from '../catalog/products.ts';
import {reconcileCatalog,projectCatalog} from '../catalog/stable.ts';
import type {Customer} from '../customers/customers.ts';
import type {PromoRule} from '../promotions/promotions.ts';
import {loadPaymentSettings,type PaymentSettings} from '../payments/settings.ts';
function sameData<T>(old:T,next:T):T{return JSON.stringify(old)===JSON.stringify(next)?old:next;}
export function useCashData(online:boolean,onError:(message:string)=>void){
  const [realCatalog,setRealCatalog]=useState<CatalogProduct[]>([]);
  const [realCustomers,setRealCustomers]=useState<Customer[]>([]);
  const [promotions,setPromotions]=useState<PromoRule[]>([]);
  const [ready,setReady]=useState(!online);
  const [settings,setSettings]=useState<PaymentSettings>(()=>online?{...loadPaymentSettings(),pix:null,applyFees:false}:loadPaymentSettings());
  const reloadBusy=useRef(false),dirty=useRef(new Set<string>()),refreshFailed=useRef(false);
  const reload = useCallback(async(topics:Topic[]|'tudo'='tudo')=>{
    if(!online)return;
    const all=topics==='tudo'||refreshFailed.current;
    if(all||topics.includes('produtos'))dirty.current.add('products');
    if(all||topics.includes('precos')){dirty.current.add('products');dirty.current.add('promotions');}
    if(all||topics.includes('clientes'))dirty.current.add('customers');
    if(all||topics.includes('configuracoes'))dirty.current.add('settings');
    if(reloadBusy.current||!dirty.current.size)return;
    reloadBusy.current=true;
    try{
      while(dirty.current.size){
        const batch=new Set(dirty.current);dirty.current.clear();
        const results=await Promise.allSettled([
          batch.has('products')&&api.get<{products:CatalogProduct[]}>('/api/products').then(p=>setRealCatalog(old=>reconcileCatalog(old,p.products))),
          batch.has('customers')&&api.get<{customers:Customer[]}>('/api/customers').then(c=>setRealCustomers(old=>sameData(old,c.customers.filter(x=>x.active)))).catch(e=>{if(e instanceof ApiError&&e.status===403)setRealCustomers(old=>old.length?[]:old);else throw e;}),
          batch.has('promotions')&&api.get<{promotions:PromoRule[]}>('/api/promotions').then(p=>setPromotions(old=>sameData(old,p.promotions))),
          batch.has('settings')&&api.get<{pix:PaymentSettings['pix'],pixDynamic?:boolean,point?:boolean,acquirers?:string[],defaultAcquirer?:string}>('/api/checkout-settings').then(config=>setSettings(old=>sameData(old,{...old,pix:config.pix,pixDynamic:config.pixDynamic,point:config.point,acquirers:config.acquirers,defaultAcquirer:config.defaultAcquirer})))
        ]);
        const failure=results.find(r=>r.status==='rejected');if(failure?.status==='rejected')throw failure.reason;
      }
      refreshFailed.current=false;setReady(true);
    }catch(e){refreshFailed.current=true;setReady(false);dirty.current.clear();onError((e as Error).message);}
    finally{reloadBusy.current=false;}
  },[online,onError]);
  useEffect(()=>{
    if(!online)return;
    const firstLoad=setTimeout(()=>void reload(),500);
    const rt=connectRealtime({url:(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/caixa',token:isLanCash()?lanToken():null,onChange:topics=>{clearTimeout(firstLoad);invalidateReads(topics);void reload(topics)}});
    let ticks=0;
    const t=setInterval(()=>{if(refreshFailed.current||rt.status!=='online'||++ticks%4===0)void reload();},30000);
    return()=>{clearTimeout(firstLoad);rt.stop();clearInterval(t);};
  },[reload,online]);
  const PRODUCTS = useMemo<Product[]>(()=>online?projectCatalog(realCatalog):DEMO_PRODUCTS,[online,realCatalog]);
  const CATALOG_BY_ID = useMemo(()=>new Map(PRODUCTS.map(p=>[p.id,p])),[PRODUCTS]);
  const CATEGORIES = useMemo(()=>online?[...new Set(PRODUCTS.map(p=>p.category))].sort().map(id=>({id,label:DEMO_CATEGORIES.find(c=>c.id===id)?.label??id})):DEMO_CATEGORIES,[online,PRODUCTS]);

 return {realCatalog,realCustomers,promotions,ready,settings,reload,PRODUCTS,CATALOG_BY_ID,CATEGORIES};
}
