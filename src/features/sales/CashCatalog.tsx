import {memo,useCallback,useMemo,useState,useEffect,type RefObject} from 'react';
import {Barcode,LayoutGrid,List,Plus,ScanLine,Search,Star} from 'lucide-react';
import {CategoryIcon,ProductArt} from '../../components/ProductArt.tsx';
import {formatBRL} from '../../domain/money.ts';
import {filterProducts,type SortKey} from '../../domain/search.ts';
import type {CategoryId,Product} from '../../domain/types.ts';
import {readFavorites,toggleFavorite} from './quick.ts';
type InputRef=RefObject<HTMLInputElement|null>;
type Scan=(code:string)=>string|null;
const ScannerField=memo(function ScannerField({eanRef,scan}:{eanRef:InputRef,scan:Scan}){
  const [ean,setEan]=useState('');
  const [eanError,setEanError]=useState<string|null>(null);
  return (<form className="field" onSubmit={e=>{e.preventDefault();const code=ean.trim();if(!code)return;const error=scan(code);setEanError(error);if(!error)setEan('');}}>
              <label htmlFor="ean">Código de barras (EAN)</label>
              <div className={`input ${eanError ? 'invalid' : ''}`}>
                <Barcode size={18} />
                <input
                  id="ean"
                  ref={eanRef}
                  value={ean}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="Bipe o código"
                  onChange={(e) => { setEan(e.target.value); setEanError(null); }}
                />
                <button type="submit" className="icon-btn ghost" aria-label="Adicionar pelo código"><ScanLine size={18} /></button>
              </div>
              {eanError && <span className="field-error" role="alert">{eanError}</span>}
            </form>);
});
export const CashCatalog=memo(function CashCatalog({catalog,categories,operatorId,eanRef,searchRef,addProduct,scan,focusScanner,onQuickProduct}:{catalog:Product[],categories:{id:string,label:string}[],operatorId:string,eanRef:InputRef,searchRef:InputRef,addProduct:(id:string)=>void,scan:Scan,focusScanner:()=>void,onQuickProduct?:()=>void}){
  const [category,setCategory]=useState<CategoryId|'todos'>('todos');
  const [query,setQuery]=useState('');
  const [sort,setSort]=useState<SortKey>('mais-vendidos');
  const [view,setView]=useState<'grid'|'list'>('grid');
  const [visibleCount,setVisibleCount]=useState(80);
  const [favorites,setFavorites]=useState(()=>readFavorites(localStorage,operatorId));
  const [favoriteOnly,setFavoriteOnly]=useState(false);
  useEffect(()=>{try{const key='marketpdv:favoritos:'+operatorId,value=JSON.stringify(favorites);if(localStorage.getItem(key)!==value)localStorage.setItem(key,value);}catch{}},[favorites,operatorId]);
  useEffect(()=>setVisibleCount(80),[category,query,sort]);
  const products=useMemo(()=>filterProducts(catalog,{category,query,sort}).filter(p=>!favoriteOnly||favorites.includes(p.id)),[catalog,category,query,sort,favoriteOnly,favorites]);
  const favorite=useCallback((id:string)=>setFavorites(old=>old.includes(id)||old.length<12?toggleFavorite(old,id):old),[]);
  return (<>        {/* ===== Categorias ===== */}
        <aside className="categories" aria-label="Categorias">
          <h3>Categorias</h3>
          <button className={`cat ${category === 'todos' ? 'active' : ''}`} onClick={() => setCategory('todos')}>
            <LayoutGrid size={16} />Todos os produtos
          </button>
          {categories.map((c) => (
            <button key={c.id} className={`cat ${category === c.id ? 'active' : ''}`} onClick={() => setCategory(c.id)}>
              <CategoryIcon category={c.id} />{c.label}
            </button>
          ))}
        </aside>

        {/* ===== Produtos ===== */}
        <section className="catalog panel" aria-label="Produtos">
          <div className="lookup">
            <ScannerField eanRef={eanRef} scan={scan}/>
            <div className="field grow">
              <label htmlFor="busca">ou busque por nome, código ou referência</label>
              <div className="input">
                <Search size={18} />
                <input
                  id="busca"
                  ref={searchRef}
                  value={query}
                  placeholder="Buscar produto..."
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && products.length === 1) { addProduct(products[0].id); setQuery(''); }
                    if (e.key === 'Escape') { setQuery(''); focusScanner(); }
                  }}
                />
                <kbd>F2</kbd>
              </div>
            </div>
          </div>

          <div className="catalog-head">
            <h2>Produtos <small className="muted">{products.length} encontrados</small></h2>
            <div className="catalog-tools">
              {onQuickProduct&&<button className="btn" onClick={onQuickProduct}><Plus size={15}/> Cadastro rápido</button>}
              <button className={'btn'+(favoriteOnly?' primary':'')} aria-pressed={favoriteOnly} onClick={()=>{setFavoriteOnly(v=>!v);setVisibleCount(80)}}><Star size={15}/> Favoritos</button>
              <label htmlFor="ordem">Ordenar:</label>
              <select id="ordem" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="mais-vendidos">Mais vendidos</option>
                <option value="nome">Nome (A–Z)</option>
                <option value="menor-preco">Menor preço</option>
                <option value="maior-preco">Maior preço</option>
              </select>
              <div className="segmented" role="group" aria-label="Visualização">
                <button className={view === 'grid' ? 'on' : ''} aria-pressed={view === 'grid'} aria-label="Grade" onClick={() => setView('grid')}><LayoutGrid size={15} /></button>
                <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} aria-label="Lista" onClick={() => setView('list')}><List size={15} /></button>
              </div>
            </div>
          </div>

          {products.length === 0 ? (
            <div className="empty">
              <Search size={28} />
              <p>Nenhum produto encontrado{query && <> para “{query}”</>}.</p>
              <button className="btn" onClick={() => { setQuery(''); setCategory('todos'); }}>Limpar filtros</button>
            </div>
          ) : (
            <div className={view === 'grid' ? 'grid' : 'rows'}>
              {products.slice(0,visibleCount).map(p=><ProductCard key={p.id} product={p} view={view} add={addProduct} favorite={favorite} starred={favorites.includes(p.id)}/>)}
              {products.length>visibleCount&&<button className="btn catalog-more" onClick={()=>setVisibleCount(n=>n+80)}>Mostrar mais {Math.min(80,products.length-visibleCount)} de {products.length-visibleCount}</button>}
            </div>
          )}
        </section>

</>);
});
const ProductCard=memo(function ProductCard({product:p,view,add,favorite,starred}:{product:Product,view:'grid'|'list',add:(id:string)=>void,favorite:(id:string)=>void,starred:boolean}){return <article className="card"><button className={'favorite-btn'+(starred?' starred':'')} aria-label={(starred?'Remover dos favoritos ':'Favoritar ')+p.name} aria-pressed={starred} onClick={()=>favorite(p.id)}><Star size={15} fill={starred?'currentColor':'none'}/></button><ProductArt category={p.category} size={view==='grid'?64:36}/><div className="card-info"><h4>{p.name}</h4><span className="muted">{p.detail}</span></div><div className="card-foot"><strong className="price">{formatBRL(p.price)}{p.unit==='kg'&&<small> / kg</small>}</strong><button className="add-btn" aria-label={`Adicionar ${p.name}`} onClick={()=>add(p.id)}><Plus size={16} strokeWidth={3}/></button></div></article>});

