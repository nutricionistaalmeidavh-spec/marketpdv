import type {CatalogProduct} from './products.ts';
import type {Product} from '../../domain/types.ts';
const fields=['id','code','name','detail','category','price','cost','unit','minStock','active','parentId','tracksLots','service'] as const;
export function sameCatalogProduct(a:CatalogProduct,b:CatalogProduct):boolean{
  return fields.every(k=>a[k]===b[k])&&a.eans.length===b.eans.length&&a.eans.every((e,i)=>e===b.eans[i]);
}
/** Preserva objetos não alterados, inclusive quando outro SKU muda. */
export function reconcileCatalog(old:CatalogProduct[],next:CatalogProduct[]):CatalogProduct[]{
  const byId=new Map(old.map(p=>[p.id,p]));
  const result=next.map(p=>{const previous=byId.get(p.id);return previous&&sameCatalogProduct(previous,p)?previous:p;});
  return old.length===result.length&&old.every((p,i)=>p===result[i])?old:result;
}
const projections=new WeakMap<CatalogProduct,{rank:number;product:Product}>();
export function projectCatalog(catalog:CatalogProduct[]):Product[]{
 return catalog.filter(p=>p.active).map((p,i)=>{
  const old=projections.get(p);if(old?.rank===i)return old.product;
  const product:Product={id:p.id,ean:p.eans[0]??'',eans:p.eans,code:p.code,name:p.name,detail:p.detail,category:p.category,price:p.price,unit:p.unit,service:p.service,salesRank:i};
  projections.set(p,{rank:i,product});return product;
 });
}
