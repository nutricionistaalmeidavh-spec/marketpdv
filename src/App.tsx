import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote, Barcode, Bell, Calendar, ChartNoAxesColumn, Check, ChevronDown, Clock, CreditCard,
  Diamond, Keyboard, LayoutGrid, List, Minus, Package, Pause, Plus, Printer, ScanLine, Search,
  Settings, ShoppingCart, Square, Tag, Trash2, User, UserPlus, Users, Wallet, X, ShoppingBasket,
  RotateCcw,Star,Undo2,
} from 'lucide-react';
import { CATALOG_BY_ID as DEMO_CATALOG, CATEGORIES as DEMO_CATEGORIES, PRODUCTS as DEMO_PRODUCTS } from './data/catalog.ts';
import {
  addItem, change, computeTotals, lineSubtotal, newSale, NO_DISCOUNT, removeItem, setDiscount, setQty,
} from './domain/cart.ts';
import { formatBRL, parseBRL, type Cents } from './domain/money.ts';
import { filterProducts, findByEan, type SortKey } from './domain/search.ts';
import type { CategoryId, PaymentMethod, Sale, Product } from './domain/types.ts';
import { CategoryIcon, ProductArt } from './components/ProductArt.tsx';
import { Modal } from './components/Modal.tsx';
import { useSession } from './auth/AuthGate.tsx';
import {connectRealtime} from './features/rede/realtime-client.ts';
import { api, ApiError, command, newCommandId,isLanCash,lanToken } from './api/client.ts';
import {readFavorites,toggleFavorite,undoLast,type AddEvent} from './features/sales/quick.ts';
import {WeightDialog} from './features/peripherals/WeightDialog.tsx';
import { PaymentDialog } from './features/payments/PaymentDialog.tsx';
import { loadPaymentSettings, type PaymentSettings } from './features/payments/settings.ts';
import type { CheckoutResult } from './features/payments/checkout.ts';
import { METHOD_LABEL } from './features/cash/shift.ts';
import { CashMoveDialog, CloseShiftDialog, OpenShiftDialog, useShift } from './features/cash/CashDialogs.tsx';

import type { CatalogProduct } from './features/catalog/products.ts';
import { resolveScan } from './features/catalog/products.ts';
import type { Customer } from './features/customers/customers.ts';
import { activePromotions, promotionDiscounts, type PromoRule } from './features/promotions/promotions.ts';
const STORAGE_KEY = 'marketpdv:caixa:v2';
const OPERATOR_LOCAL = 'João Silva';
const REGISTER = 'Caixa 01';
const CUSTOMERS_DEFAULT = ['Consumidor final', 'Maria Oliveira', 'Carlos Pereira'];


interface Receipt {
  sale: Sale;
  products?: Product[];
  method: PaymentMethod;
  /** Pagamento misto (P1). Cupons antigos só têm `method`/`received`. */
  payments?: { method: PaymentMethod; amount: number }[];
  installments?: number;
  subtotal: Cents;
  discount: Cents;
  total: Cents;
  received: Cents;
  change: Cents;
  at: string;
}

interface Persisted {
  sale: Sale;
  suspended: Sale[];
  nextNumber: number;
  lastReceipt: Receipt | null;
  customers: string[];
}

function demoState(): Persisted {
  let sale = newSale(154);
  sale = addItem(sale, 'p01');
  sale = addItem(sale, 'p03');
  sale = addItem(sale, 'p02', 2);
  sale = addItem(sale, 'p06');
  return { sale, suspended: [], nextNumber: 155, lastReceipt: null, customers: CUSTOMERS_DEFAULT };
}

function loadState(key: string): Persisted {
  if (new URLSearchParams(location.search).has('demo')) return demoState();
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as Persisted;
  } catch { /* estado corrompido: começa do zero */ }
  return { sale: newSale(1), suspended: [], nextNumber: 2, lastReceipt: null, customers: CUSTOMERS_DEFAULT };
}

const saleNo = (n: number) => `Nº ${String(n).padStart(6, '0')}`;

type ModalKind = null | 'pay' | 'cancel' | 'shortcuts' | 'receipt' | 'customer' | 'suspended' | 'cash-menu' | 'suprimento' | 'sangria' | 'close-shift';

declare global {
  interface Window {
    marketpdv?: { minimize(): void; maximize(): void; close(): void };
  }
}

export default function App() {
  const session = useSession();
  const OPERATOR = session.user?.name ?? OPERATOR_LOCAL;
  const storageKey = STORAGE_KEY + ':' + (session.user?.id ?? 'demo');
  const [state, setState] = useState<Persisted>(()=>loadState(storageKey));
  const [realCatalog,setRealCatalog]=useState<CatalogProduct[]>([]);
  const [realCustomers,setRealCustomers]=useState<Customer[]>([]);
  const [promotions,setPromotions]=useState<PromoRule[]>([]);
  const [ready,setReady]=useState(!session.online);
  const [settings,setSettings]=useState<PaymentSettings>(()=>session.online?{...loadPaymentSettings(),pix:null,applyFees:false}:loadPaymentSettings());
  const reloadBusy=useRef(false),reloadAgain=useRef(false);
  const reload = useCallback(async()=>{
    if(!session.online)return;
    if(reloadBusy.current){reloadAgain.current=true;return;}
    reloadBusy.current=true;
    try {
      const [p,c,promo,config]=await Promise.all([
        api.get<{products:CatalogProduct[]}>('/api/products'),
        api.get<{customers:Customer[]}>('/api/customers').catch(()=>({customers:[]})),
        api.get<{promotions:PromoRule[]}>('/api/promotions'),
        api.get<{pix:PaymentSettings['pix'],pixDynamic?:boolean,point?:boolean}>('/api/checkout-settings')
      ]);
      setRealCatalog(old=>sameData(old,p.products));setRealCustomers(old=>sameData(old,c.customers.filter(x=>x.active)));setPromotions(old=>sameData(old,promo.promotions));setSettings(s=>sameData(s,{...s,pix:config.pix,pixDynamic:config.pixDynamic,point:config.point}));setReady(true);
    } catch(e) {setReady(false);setToast((e as Error).message);}
    finally{reloadBusy.current=false;if(reloadAgain.current){reloadAgain.current=false;void reload();}}
  },[session.online]);
  useEffect(()=>{if(!session.online)return;void reload();const rt=connectRealtime({url:(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/caixa',token:isLanCash()?lanToken():null,onChange:topics=>{if(topics==='tudo'||topics.some(t=>t==='produtos'||t==='precos'))void reload()}});const t=setInterval(()=>void reload(),30000);return()=>{rt.stop();clearInterval(t);}},[reload,session.online]);
  const PRODUCTS = useMemo<Product[]>(()=>session.online?realCatalog.filter(p=>p.active).map((p,i)=>({id:p.id,ean:p.eans[0]??'',eans:p.eans,code:p.code,name:p.name,detail:p.detail,category:p.category,price:p.price,unit:p.unit,salesRank:i})):DEMO_PRODUCTS,[session.online,realCatalog]);
  const CATALOG_BY_ID = useMemo(()=>new Map(PRODUCTS.map(p=>[p.id,p])),[PRODUCTS]);
  const CATEGORIES = useMemo(()=>session.online?[...new Set(PRODUCTS.map(p=>p.category))].sort().map(id=>({id,label:DEMO_CATEGORIES.find(c=>c.id===id)?.label??id})):DEMO_CATEGORIES,[session.online,PRODUCTS]);
  // Um commandId por venda em pagamento: repetir após falha de rede não duplica a venda.
  const saleCommandId = useRef<{ number: number; id: string } | null>(null);
  const finalizing = useRef(false);
  const [checkoutId,setCheckoutId]=useState<string|undefined>();
  const [recovering,setRecovering]=useState(false);
  const [pendingReview,setPendingReview]=useState(false);
  const { sale, suspended, lastReceipt } = state;
  const customers = session.online?['Consumidor final',...realCustomers.map(c=>c.name)]:state.customers;

  const [category, setCategory] = useState<CategoryId | 'todos'>('todos');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('mais-vendidos');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [visibleCount,setVisibleCount]=useState(80);
  const [favorites,setFavorites]=useState(()=>readFavorites(localStorage,session.user?.id??'demo'));
  const [favoriteOnly,setFavoriteOnly]=useState(false);
  const [history,setHistory]=useState<AddEvent[]>([]);
  useEffect(()=>{try{localStorage.setItem('marketpdv:favoritos:'+(session.user?.id??'demo'),JSON.stringify(favorites));}catch{}},[favorites,session.user?.id]);
  useEffect(()=>setHistory([]),[sale.number]);
  useEffect(()=>setVisibleCount(80),[category,query,sort]);
  const [ean, setEan] = useState('');
  const [eanError, setEanError] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>('dinheiro');
  const [modal, setModal] = useState<ModalKind>(null);
  const [weigh,setWeigh]=useState<Product|null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [discountMode, setDiscountMode] = useState<'value' | 'percent'>(
    sale.discount.kind === 'percent' ? 'percent' : 'value',
  );
  const [discountText, setDiscountText] = useState(() =>
    sale.discount.kind === 'percent' ? String(sale.discount.percent) : formatBRL(sale.discount.cents),
  );
  const [now, setNow] = useState(() => new Date());
  const paymentSettings = settings;
  const recoverPending=useCallback(async()=>{
    if(!session.online)return;
    const pendingKey=storageKey+':pending';
    let pending:{id:string,number:number}|null=null;
    try{pending=JSON.parse(localStorage.getItem(pendingKey)??'null');}catch{return;}
    if(!pending)return;
    setRecovering(true);
    try{
      const {sale:done}=await api.get<{sale:null|{number:number,customer:string|null,subtotal:number,discount:number,total:number,paid:number,change:number,createdAt:number,items:{productId:string,name:string,ean:string|null,unitPrice:number,qty:number}[],payments:{method:PaymentMethod,amount:number}[]}}>('/api/sales/by-command?id='+encodeURIComponent(pending.id));
      if(done){
        const r:Receipt={sale:{number:done.number,customer:done.customer??'Consumidor final',lines:done.items.map(i=>({productId:i.productId,qty:i.qty/1000})),discount:{kind:'value',cents:done.discount}},products:done.items.map(i=>({id:i.productId,name:i.name,detail:'',ean:i.ean??'',price:i.unitPrice,category:'',salesRank:0})),method:done.payments[0]?.method??'dinheiro',payments:done.payments,subtotal:done.subtotal,discount:done.discount,total:done.total,received:done.paid,change:done.change,at:new Date(done.createdAt).toISOString()};
        setState(st=>{const next={...st,sale:st.sale.number===pending!.number?newSale(Math.max(st.nextNumber,done.number+1)):st.sale,suspended:st.suspended.filter(x=>x.number!==pending!.number),nextNumber:Math.max(st.nextNumber+1,done.number+2),lastReceipt:r};localStorage.setItem(storageKey,JSON.stringify(next));localStorage.removeItem(pendingKey);return next;});saleCommandId.current=null;setPendingReview(false);
        setToast('Venda recuperada do servidor; não é necessário cobrar novamente.');
      }else{saleCommandId.current=pending;setPendingReview(true);setToast('Venda pendente ainda não registrada. Confira o pagamento antes de finalizar.');}
    }catch(e){setToast('Não foi possível conferir venda pendente: '+(e as Error).message);return;}
    setRecovering(false);
  },[session.online,storageKey]);
  useEffect(()=>{void recoverPending()},[recoverPending]);
  async function discardPending(){
    const key=storageKey+':pending';let p:{id:string}|null=null;try{p=JSON.parse(localStorage.getItem(key)??'null')}catch{}
    if(!p)return;
    if(!window.confirm('Confirme que nenhum pagamento foi recebido nesta tentativa (ou foi integralmente estornado).'))return;
    try{const r=await api.get<{sale:unknown,pix:unknown,canDiscard:boolean}>('/api/sales/by-command?id='+encodeURIComponent(p.id));if(!r.canDiscard){setToast('Há cobrança Pix não resolvida ou venda gravada. Confira antes de descartar.');await recoverPending();return;}localStorage.removeItem(key);saleCommandId.current=null;setCheckoutId(undefined);setPendingReview(false);setRecovering(false);setToast('Tentativa descartada, carrinho preservado.');}catch(e){setToast((e as Error).message);}
  }
  const cash = useShift(session.online);
  /** Com servidor local, vender exige turno aberto. */
  const needsShift = session.online && cash.info !== null && cash.info.shift === null;

  const eanRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(state));
  }, [state, storageKey]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const focusScanner = useCallback(() => requestAnimationFrame(() => eanRef.current?.focus()), []);
  useEffect(() => { if (modal === null) focusScanner(); }, [modal, focusScanner]);

  const totals = useMemo(() => {
    const base=computeTotals(sale,CATALOG_BY_ID);
    if(!session.online)return base;
    const lines=sale.lines.flatMap(l=>{const p=CATALOG_BY_ID.get(l.productId);return p?[{sku:p.id,unit:p.unit??'un' as const,qty:p.unit==='kg'?Math.round(l.qty*1000):l.qty,price:p.price}]:[]});
    const promo=promotionDiscounts(lines,activePromotions(promotions,Date.now())).discounts.reduce((n,v)=>n+v,0);
    const discount=Math.min(base.subtotal,base.discount+promo);
    return {...base,discount,total:base.subtotal-discount};
  }, [sale,CATALOG_BY_ID,promotions,session.online,now]);
  const products = useMemo(() => filterProducts(PRODUCTS, { category, query, sort }).filter(p=>!favoriteOnly||favorites.includes(p.id)), [category, query, sort, PRODUCTS,favoriteOnly,favorites]);

  const updateSale = useCallback((fn: (s: Sale) => Sale) => {if(session.online&&localStorage.getItem(storageKey+':pending')){setToast('Confira ou descarte a tentativa de pagamento antes de modificar o carrinho.');return;}setState(st=>{const next=fn(st.sale);return next===st.sale?st:{...st,sale:next};});},[session.online,storageKey]);
  const addTracked=useCallback((id:string,qty=1)=>{if(session.online&&localStorage.getItem(storageKey+':pending')){setToast('Confira o pagamento pendente antes de adicionar itens.');return;}updateSale(s=>addItem(s,id,qty));setHistory(h=>[...h,{sku:id,qty}]);},[session.online,storageKey,updateSale]);
  const favorite=useCallback((id:string)=>setFavorites(old=>old.includes(id)||old.length<12?toggleFavorite(old,id):old),[]);

  function resetDiscountInputs() {
    setDiscountMode('value');
    setDiscountText(formatBRL(0));
  }

  function startNextSale(st: Persisted, extra: Partial<Persisted> = {}): Persisted {
    return { ...st, ...extra, sale: newSale(st.nextNumber), nextNumber: st.nextNumber + 1 };
  }

  const addProduct=useCallback((id:string)=>{
    const p=CATALOG_BY_ID.get(id);if(p?.unit==='kg'){setWeigh(p);return;}
    addTracked(id);focusScanner();
  },[CATALOG_BY_ID,addTracked,focusScanner]);

  function submitEan(e: React.FormEvent) {
    e.preventDefault();
    const code = ean.trim();
    if (!code) return;
    let p: Product|undefined;
    let qty=1;
    try {
      if(session.online){const hit=resolveScan(realCatalog,code);if(hit){p=CATALOG_BY_ID.get(hit.product.id);qty=hit.qty/1000;}}
      else p=findByEan(PRODUCTS,code);
    }catch(e){setEanError((e as Error).message);return;}
    if (!p) {
      setEanError(`Código ${code} não encontrado`);
      return;
    }
    setEanError(null);
    if(p.unit==='kg'&&qty===1&&!/^2\d{12}$/.test(code)){setWeigh(p);setEan('');return;}
    addTracked(p.id,qty);
    setEan('');
  }

  function applyDiscount(text: string, mode: 'value' | 'percent') {
    if (mode === 'percent') {
      const n = Number(text.replace(',', '.').replace('%', '').trim() || '0');
      if (!Number.isFinite(n) || n < 0 || n > 100) return;
      updateSale((s) => setDiscount(s, { kind: 'percent', percent: n }));
    } else {
      const c = parseBRL(text);
      if (c === null) return;
      updateSale((s) => setDiscount(s, { kind: 'value', cents: c }));
    }
  }

  function toggleDiscountMode() {
    const mode = discountMode === 'value' ? 'percent' : 'value';
    setDiscountMode(mode);
    const text = mode === 'percent' ? '0' : formatBRL(0);
    setDiscountText(text);
    updateSale((s) => setDiscount(s, mode === 'percent' ? { kind: 'percent', percent: 0 } : NO_DISCOUNT));
  }

  const hasItems = sale.lines.length > 0;

  function openPayment(m?: PaymentMethod) {
    if(recovering){setToast('Confira a venda anterior antes de cobrar');return;}
    if (!ready) {setToast('Aguarde a conexão com o catálogo real');return;}
    if (sale.lines.some(l=>!CATALOG_BY_ID.has(l.productId))) {setToast('Há produtos indisponíveis no carrinho; suspenda ou cancele e refaça a venda.');return;}
    if (m) setMethod(m);
    if(session.online&&!cash.info){setToast('Não foi possível conferir o turno. Tente novamente.');void cash.refresh();return;}
    if (needsShift) { setToast('Abra o caixa antes de vender'); return; }
    if (!hasItems) { setToast('Adicione itens antes de receber o pagamento'); return; }
    if(session.online){const key=storageKey+':pending';let old:{number:number,id:string}|null=null;try{old=JSON.parse(localStorage.getItem(key)??'null')}catch{};if(old&&old.number!==sale.number){setToast('Confira a venda pendente antes de iniciar outra');return;}const current=old??{number:sale.number,id:newCommandId()};saleCommandId.current=current;localStorage.setItem(key,JSON.stringify(current));setCheckoutId(current.id);}
    setModal('pay');
  }

  function suspendSale() {
    if(session.online&&localStorage.getItem(storageKey+':pending')){setToast('Finalize ou confira a venda pendente antes de suspender');return;}
    if (!hasItems) { setToast('Não há itens para suspender'); return; }
    setState((st) => startNextSale(st, { suspended: [...st.suspended, st.sale] }));
    resetDiscountInputs();
    setToast(`Venda ${saleNo(sale.number)} suspensa`);
  }

  function resumeSale(n: number) {
    if(session.online&&localStorage.getItem(storageKey+':pending')){setToast('Confira o pagamento pendente antes de retomar outra venda');return;}
    setHistory([]);
    setState((st) => {
      const target = st.suspended.find((s) => s.number === n);
      if (!target) return st;
      const rest = st.suspended.filter((s) => s.number !== n);
      // A venda atual, se tiver itens, vai para a fila de suspensas.
      const queue = st.sale.lines.length > 0 ? [...rest, st.sale] : rest;
      return { ...st, sale: target, suspended: queue };
    });
    const target = suspended.find((s) => s.number === n);
    if (target) {
      setDiscountMode(target.discount.kind);
      setDiscountText(target.discount.kind === 'percent' ? String(target.discount.percent) : formatBRL(target.discount.cents));
    }
    setModal(null);
    setToast(`Venda ${saleNo(n)} retomada`);
  }

  function confirmCancel() {
    if(session.online&&localStorage.getItem(storageKey+':pending')){setModal(null);setToast('Confira o pagamento pendente antes de cancelar');return;}
    setHistory([]);setState((st) => ({ ...st, sale: { ...newSale(st.sale.number) } }));
    resetDiscountInputs();
    setModal(null);
    setToast('Venda cancelada');
  }

  /** Grava a venda no servidor local (quando há sessão). Devolve o número oficial ou null se falhou. */
  async function recordSale(pay: CheckoutResult, approval?: { username: string; password: string }): Promise<number | null> {
    const pendingKey=storageKey+':pending';
    if (saleCommandId.current?.number !== sale.number) {
      try{const old=JSON.parse(localStorage.getItem(pendingKey)??'null');if(old?.number===sale.number&&typeof old.id==='string')saleCommandId.current=old;}catch{}
      if(saleCommandId.current?.number!==sale.number)saleCommandId.current={number:sale.number,id:newCommandId()};
    }
    localStorage.setItem(pendingKey,JSON.stringify(saleCommandId.current));
    const items = sale.lines.flatMap((l) => {
      const p = CATALOG_BY_ID.get(l.productId);
      return p ? [{ productId: p.id, ean: p.ean || null, name: `${p.name} ${p.detail}`.trim(), unitPrice: p.price, qty: Math.round(l.qty * 1000) }] : [];
    });
    try {
      const r = await command<{ number: number }>(
        'sale.finalize',
        {
          customer: sale.customer,
          items,
          discount: totals.discount,
          // Dinheiro vai com o valor entregue (o servidor calcula o troco); cartão/Pix/fiado pelo valor base.
          payments: pay.payments.map((p) => ({ method: p.method, amount: p.method === 'dinheiro' ? pay.cashReceived : p.base })),
          fiado: pay.fiado?{...pay.fiado,customerId:realCustomers.find(c=>c.name===pay.fiado?.customerId)?.id??pay.fiado.customerId}:null,
          ...(approval ? { approval } : {}),
        },
        saleCommandId.current.id,
      );
      return r.number;
    } catch (e) {
      if (e instanceof ApiError && e.needsApproval && !approval) {
        const a = await session.requestApproval(e.message);
        if (a) {
          // A aprovação é excluída do hash do comando: mantém a mesma chave.
          return recordSale(pay, a);
        }
        return null;
      }
      if(!settings.pixDynamic && !settings.point && e instanceof ApiError && e.status>=400 && e.status<500 && e.status!==409){saleCommandId.current=null;localStorage.removeItem(pendingKey);}
      setPendingReview(!!localStorage.getItem(pendingKey));
      setToast(e instanceof Error ? e.message : 'Não foi possível gravar a venda');
      return null;
    }
  }

  async function finalize(pay: CheckoutResult): Promise<boolean> {
    if(finalizing.current||recovering)return false;
    finalizing.current=true;
    try {
    const received = pay.payments.reduce((n, p) => n + (p.method === 'dinheiro' ? pay.cashReceived : p.amount), 0);
    let number = sale.number;
    if (session.online) {
      const official = await recordSale(pay);
      if (official === null) return false;
      number = official;
    }
    const r: Receipt = {
      sale: { ...sale, number },
      products: sale.lines.flatMap(l=>{const p=CATALOG_BY_ID.get(l.productId);return p?[p]:[]}),
      method: pay.payments[0]?.method ?? method,
      payments: pay.payments.map((p) => ({ method: p.method, amount: p.amount })),
      installments: pay.cardPlan?.installments,
      subtotal: totals.subtotal,
      discount: totals.discount,
      total: totals.total,
      received,
      change: pay.change,
      at: new Date().toISOString(),
    };
    saleCommandId.current = null;
    const next = startNextSale(session.online ? { ...state, nextNumber: number + 1 } : state,{lastReceipt:r});
    localStorage.setItem(storageKey,JSON.stringify(next));
    localStorage.removeItem(storageKey+':pending');
    setPendingReview(false);setCheckoutId(undefined);
    setState(next);
    resetDiscountInputs();
    setMethod('dinheiro');
    setModal(null);
    void cash.refresh();
    setToast(
      `Venda ${saleNo(number)} finalizada` +
        (r.change > 0 ? `. Troco: ${formatBRL(r.change)}` : ''),
    );
    return true;
    } finally {finalizing.current=false;}
  }

  // Atalhos de teclado do caixa.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (modal !== null) return;
      const map: Record<string, () => void> = {
        F1: () => setModal('shortcuts'),
        F2: () => searchRef.current?.focus(),
        F3: () => eanRef.current?.focus(),
        F5: () => openPayment('dinheiro'),
        F6: () => openPayment('debito'),
        F7: () => openPayment('pix'),
        F8: suspendSale,
        F9: () => (hasItems ? setModal('cancel') : setToast('Não há venda para cancelar')),
        F10: () => openPayment(),
        F11: () => (lastReceipt ? setModal('receipt') : setToast('Nenhum cupom emitido ainda')),
        F12: () => (session.online ? setModal('cash-menu') : setToast('Turno de caixa exige o servidor local')),
      };
      const fn = map[e.key];
      if (fn) { e.preventDefault(); fn(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });



  const dateLabel = now.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    .replace(/^./, (c) => c.toUpperCase()).replace(/\./g, '');
  const timeLabel = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="app">
      {pendingReview&&!recovering&&<div className="pending-review" role="status">Pagamento pendente: confira antes de cobrar novamente. <button className="btn" onClick={()=>void recoverPending()}>Conferir venda</button><button className="btn" onClick={()=>void discardPending()}>Descartar tentativa não paga</button></div>}
      {recovering&&<div role="alert" className="toast error">Conferindo venda pendente. <button className="btn" onClick={()=>void recoverPending()}>Tentar novamente</button></div>}
      {/* ===== Barra superior ===== */}
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><ShoppingCart size={20} /></span>
          <div>
            <div className="brand-name">Market<span>PDV</span></div>
            <div className="brand-sub">PDV – Mercado e Conveniência</div>
          </div>
        </div>
        <nav className="mainnav" aria-label="Módulos">
          <button className="nav-item active" aria-current="page"><Wallet size={16} />Caixa</button>
          <button className="nav-item" onClick={()=>{location.hash='#/gestao/produtos';}}><Package size={16} />Produtos</button>
          <button className="nav-item" onClick={()=>{location.hash='#/gestao/clientes';}}><Users size={16} />Clientes</button>
          <button className="nav-item" onClick={() => { location.hash = '#/gestao/painel'; }}><ChartNoAxesColumn size={16} />Relatórios</button>
          <button className="nav-item" onClick={()=>{location.hash='#/gestao/configuracoes';}}><Settings size={16} />Configurações</button>
        </nav>
        <div className="topbar-right">
          <button className="icon-btn" aria-label="Notificações" onClick={() => setToast('Nenhuma notificação nova')}>
            <Bell size={18} />
          </button>
          <div
            className="operator"
            role={session.online ? 'button' : undefined}
            tabIndex={session.online ? 0 : undefined}
            title={session.online ? `Operador: ${OPERATOR}. Clique para sair` : `Operador: ${OPERATOR}`}
            onClick={session.online ? session.logout : undefined}
            onKeyDown={session.online ? (e) => e.key === 'Enter' && session.logout() : undefined}
          >
            <span className="avatar"><User size={16} /></span>
            <div>
              <strong>{session.online ? OPERATOR : 'Operador'}</strong>
              <small>{REGISTER}</small>
            </div>
            <ChevronDown size={14} />
          </div>
          {window.marketpdv && (
            <div className="window-ctrls">
              <button aria-label="Minimizar" onClick={() => window.marketpdv?.minimize()}><Minus size={14} /></button>
              <button aria-label="Maximizar" onClick={() => window.marketpdv?.maximize()}><Square size={12} /></button>
              <button aria-label="Fechar" onClick={() => window.marketpdv?.close()}><X size={14} /></button>
            </div>
          )}
        </div>
      </header>

      <main className="workspace">
        {/* ===== Categorias ===== */}
        <aside className="categories" aria-label="Categorias">
          <h3>Categorias</h3>
          <button className={`cat ${category === 'todos' ? 'active' : ''}`} onClick={() => setCategory('todos')}>
            <LayoutGrid size={16} />Todos os produtos
          </button>
          {CATEGORIES.map((c) => (
            <button key={c.id} className={`cat ${category === c.id ? 'active' : ''}`} onClick={() => setCategory(c.id)}>
              <CategoryIcon category={c.id} />{c.label}
            </button>
          ))}
        </aside>

        {/* ===== Produtos ===== */}
        <section className="catalog panel" aria-label="Produtos">
          <div className="lookup">
            <form className="field" onSubmit={submitEan}>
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
            </form>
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

        {/* ===== Venda ===== */}
        <section className="sale panel" aria-label="Venda em andamento">
          <div className="sale-head">
            <h2><ShoppingCart size={20} />Venda em andamento</h2>
            <div className="sale-badges">
              {suspended.length > 0 && (
                <button className="badge warn" onClick={() => setModal('suspended')}>
                  <RotateCcw size={12} />{suspended.length} suspensa{suspended.length > 1 ? 's' : ''}
                </button>
              )}
              <button className="icon-btn outline" aria-label="Desfazer último item" title="Desfazer última adição" disabled={!history.length||pendingReview} onClick={()=>{if(session.online&&localStorage.getItem(storageKey+':pending'))return;const result=undoLast(sale.lines,history);updateSale(s=>({...s,lines:result.lines}));setHistory(result.history);}}><Undo2 size={16}/></button><span className="badge">{saleNo(sale.number)}</span>
            </div>
          </div>

          <label className="label" htmlFor="cliente">Cliente</label>
          <div className="customer-row">
            <div className="input select">
              <User size={16} />
              <select id="cliente" value={sale.customer} onChange={(e) => updateSale((s) => ({ ...s, customer: e.target.value }))}>
                {customers.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
            <button className="icon-btn outline" aria-label="Novo cliente" onClick={() => setModal('customer')}>
              <UserPlus size={18} />
            </button>
          </div>

          <div className="items">
            <div className="items-head">
              <span>Item</span><span>Qtd</span><span>Valor unit.</span><span>Subtotal</span><span />
            </div>
            {!hasItems ? (
              <div className="empty small">
                <ShoppingBasket size={26} />
                <p>Nenhum item na venda.<br />Bipe um código ou clique em <b>+</b> em um produto.</p>
              </div>
            ) : (
              <ul>
                {sale.lines.map((l) => {
                  const p = CATALOG_BY_ID.get(l.productId);
                  if (!p) return null;
                  return (
                    <li key={l.productId} className="item">
                      <div className="item-desc">
                        <ProductArt category={p.category} size={30} />
                        <div>
                          <strong>{p.name} {p.detail}</strong>
                          <small>{p.ean}</small>
                        </div>
                      </div>
                      <div className="stepper">
                        <button aria-label={`Diminuir ${p.name}`} onClick={() => {setHistory([]);updateSale(s=>setQty(s,l.productId,Math.round((l.qty-(p.unit==='kg'?0.1:1))*1000)/1000));}}><Minus size={12} /></button>
                        <span aria-live="polite">{l.qty}</span>
                        <button aria-label={`Aumentar ${p.name}`} onClick={() => {setHistory([]);updateSale(s=>setQty(s,l.productId,Math.round((l.qty+(p.unit==='kg'?0.1:1))*1000)/1000));}}><Plus size={12} /></button>
                      </div>
                      <span className="num">{formatBRL(p.price)}</span>
                      <strong className="num">{formatBRL(lineSubtotal(l, p))}</strong>
                      <button className="icon-btn danger" aria-label={`Remover ${p.name}`} onClick={() => {setHistory([]);updateSale(s=>removeItem(s,l.productId));}}>
                        <Trash2 size={15} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="summary">
            <div className="sum-row">
              <span>Subtotal <small>({totals.itemCount} {totals.itemCount === 1 ? 'item' : 'itens'})</small></span>
              <strong>{formatBRL(totals.subtotal)}</strong>
            </div>
            <div className="sum-row">
              <span className="with-icon"><Tag size={15} />Desconto</span>
              <div className="discount">
                <input
                  aria-label={discountMode === 'value' ? 'Desconto em reais' : 'Desconto em percentual'}
                  value={discountText}
                  disabled={!hasItems}
                  onChange={(e) => { setDiscountText(e.target.value); applyDiscount(e.target.value, discountMode); }}
                  onBlur={() => discountMode === 'value' && setDiscountText(formatBRL(sale.discount.kind === 'value' ? sale.discount.cents : 0))}
                />
                <button
                  className={`pct ${discountMode === 'percent' ? 'on' : ''}`}
                  aria-pressed={discountMode === 'percent'}
                  aria-label="Desconto em percentual"
                  disabled={!hasItems}
                  onClick={toggleDiscountMode}
                >%</button>
              </div>
            </div>
            {totals.discount > 0 && (
              <div className="sum-row discount-applied"><span>Desconto aplicado</span><span>− {formatBRL(totals.discount)}</span></div>
            )}
            <div className="total">
              <span>Total a pagar</span>
              <strong data-testid="total">{formatBRL(totals.total)}</strong>
            </div>
          </div>

          <div className="pay-methods" role="group" aria-label="Forma de pagamento">
            <button className="pay" onClick={() => openPayment('dinheiro')}><Banknote size={24} /><b>Dinheiro</b><small>F5</small></button>
            <button className="pay" onClick={() => openPayment('debito')}><CreditCard size={24} /><b>Cartão</b><small>F6</small></button>
            <button className="pay pix" onClick={() => openPayment('pix')}><Diamond size={24} /><b>Pix</b><small>F7</small></button>
          </div>

          <div className="actions">
            <button className="act" onClick={suspendSale}><Pause size={16} /><span><b>Suspender</b><small>F8</small></span></button>
            <button className="act cancel" onClick={() => (hasItems ? setModal('cancel') : setToast('Não há venda para cancelar'))}>
              <X size={18} /><span><b>Cancelar</b><small>F9</small></span>
            </button>
            <button className="act finish" onClick={() => openPayment()}>
              <Check size={20} /><span><b>Finalizar venda</b><small>F10</small></span>
            </button>
          </div>
        </section>
      </main>

      {/* ===== Rodapé ===== */}
      <footer className="statusbar">
        <span className={needsShift ? 'status-off' : 'status-ok'}><i />{REGISTER} – {needsShift ? 'Fechado' : 'Aberto'}</span>
        <span><User size={14} />Operador: {OPERATOR}</span>
        <span><Calendar size={14} />{dateLabel}</span>
        <span><Clock size={14} />{timeLabel}</span>
        <span className="spacer" />
        <button className="link" onClick={() => (lastReceipt ? setModal('receipt') : setToast('Nenhum cupom emitido ainda'))}>
          <Printer size={14} />Imprimir último cupom (F11)
        </button>
        {session.online && (
          <button className="link" onClick={() => setModal('cash-menu')}><Wallet size={14} />Caixa (F12)</button>
        )}
        <button className="link" onClick={() => setModal('shortcuts')}><Keyboard size={14} />Atalhos (F1)</button>
      </footer>

      {toast && <div className="toast" role="status">{toast}</div>}

      {weigh&&<WeightDialog product={weigh} onClose={()=>setWeigh(null)} onAdd={q=>{addTracked(weigh.id,q);setWeigh(null);focusScanner();}}/>}
      {modal === 'pay' && (
        <PaymentDialog
          checkoutId={checkoutId}
          total={totals.total}
          initialMethod={method}
          customer={sale.customer}
          settings={paymentSettings}
          onClose={()=>{setModal(null);if(session.online&&localStorage.getItem(storageKey+':pending'))setPendingReview(true);}}
          onConfirm={finalize}
        />
      )}
      {needsShift && modal === null && (
        <OpenShiftDialog operator={OPERATOR} onLogout={session.logout} onOpened={() => { void cash.refresh(); setToast('Caixa aberto. Boas vendas!'); }} />
      )}
      {modal === 'cash-menu' && cash.info?.shift && (
        <Modal title="Caixa" onClose={() => setModal(null)}>
          <p>Turno aberto às {new Date(cash.info.shift.openedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} com fundo de {formatBRL(cash.info.shift.opening)}.</p>
          <div className="cash-menu">
            <button className="btn" data-autofocus onClick={() => setModal('suprimento')}>Suprimento</button>
            <button className="btn" onClick={() => setModal('sangria')}>Sangria</button>
            <button className="btn danger" onClick={() => setModal('close-shift')}>Fechar caixa</button>
          </div>
        </Modal>
      )}
      {(modal === 'suprimento' || modal === 'sangria') && (
        <CashMoveDialog kind={modal} onClose={() => setModal(null)} onDone={(msg) => { setModal(null); setToast(msg); void cash.refresh(); }} />
      )}
      {modal === 'close-shift' && cash.info?.shift && (
        <CloseShiftDialog info={cash.info} onClose={() => setModal(null)} onClosed={() => { setModal(null); void cash.refresh(); }} />
      )}
      {modal === 'cancel' && (
        <Modal
          title="Cancelar venda?"
          onClose={() => setModal(null)}
          footer={<>
            <button className="btn" onClick={() => setModal(null)} data-autofocus>Voltar</button>
            <button className="btn danger" onClick={confirmCancel}>Cancelar venda</button>
          </>}
        >
          <p>A venda {saleNo(sale.number)} tem {totals.itemCount} {totals.itemCount === 1 ? 'item' : 'itens'} no total de <b>{formatBRL(totals.total)}</b>. Todos os itens serão removidos.</p>
        </Modal>
      )}
      {modal === 'suspended' && (
        <Modal title="Vendas suspensas" onClose={() => setModal(null)}>
          <ul className="suspended-list">
            {suspended.map((s) => {
              const t = computeTotals(s, CATALOG_BY_ID);
              return (
                <li key={s.number}>
                  <div><b>{saleNo(s.number)}</b><small>{s.customer} · {t.itemCount} itens</small></div>
                  <strong>{formatBRL(t.total)}</strong>
                  <button className="btn" onClick={() => resumeSale(s.number)}>Retomar</button>
                </li>
              );
            })}
          </ul>
        </Modal>
      )}
      {modal === 'customer' && (
        <CustomerDialog
          onClose={() => setModal(null)}
          onSave={async (name) => {
            if(session.online){
              try {await command('customer.save',{id:newCommandId(),name,cpf:'',phone:'',addresses:[],creditLimit:0,active:true});await reload();}
              catch(e){setToast((e as Error).message);return;}
            }
            setState((st) => ({
              ...st,
              customers: st.customers.includes(name) ? st.customers : [...st.customers, name],
              sale: { ...st.sale, customer: name },
            }));
            setModal(null);
          }}
        />
      )}
      {modal === 'shortcuts' && (
        <Modal title="Atalhos do caixa" onClose={() => setModal(null)}>
          <dl className="shortcuts">
            {[
              ['F1', 'Ver atalhos'], ['F2', 'Buscar produto'], ['F3', 'Voltar ao código de barras'],
              ['F5', 'Pagar em dinheiro'], ['F6', 'Pagar com cartão'], ['F7', 'Pagar com Pix'],
              ['F8', 'Suspender venda'], ['F9', 'Cancelar venda'], ['F10', 'Finalizar venda'],
              ['F11', 'Imprimir último cupom'], ['Esc', 'Fechar janela / limpar busca'],
            ].map(([k, v]) => (<div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>))}
          </dl>
        </Modal>
      )}
      {modal === 'receipt' && lastReceipt && (
        <Modal
          title="Último cupom"
          width={380}
          onClose={() => setModal(null)}
          footer={<>
            <button className="btn" onClick={() => setModal(null)}>Fechar</button>
            <button className="btn primary" onClick={() => window.print()} data-autofocus><Printer size={16} />Imprimir</button>
          </>}
        >
          <ReceiptView r={lastReceipt} />
        </Modal>
      )}
    </div>
  );
}


function CustomerDialog({ onClose, onSave }: { onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  const valid = name.trim().length >= 3;
  return (
    <Modal
      title="Novo cliente"
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Voltar</button>
        <button className="btn primary" disabled={!valid} onClick={() => onSave(name.trim())}>Salvar</button>
      </>}
    >
      <form onSubmit={(e) => { e.preventDefault(); if (valid) onSave(name.trim()); }}>
        <label className="label" htmlFor="nome-cliente">Nome do cliente</label>
        <div className="input"><User size={16} /><input id="nome-cliente" data-autofocus value={name} onChange={(e) => setName(e.target.value)} /></div>
      </form>
    </Modal>
  );
}

function ReceiptView({ r }: { r: Receipt }) {
  return (
    <div className="receipt" id="cupom">
      <p className="center"><b>MarketPDV</b><br />Mercado e Conveniência<br />CUPOM NÃO FISCAL</p>
      <p>{saleNo(r.sale.number)} · {new Date(r.at).toLocaleString('pt-BR')}<br />Cliente: {r.sale.customer}</p>
      <hr />
      {r.sale.lines.map((l) => {
        const p = r.products?.find(p=>p.id===l.productId) ?? DEMO_CATALOG.get(l.productId);
        if (!p) return null;
        return (
          <div key={l.productId} className="r-line">
            <span>{l.qty} x {p.name} {p.detail}</span>
            <span>{formatBRL(lineSubtotal(l, p))}</span>
          </div>
        );
      })}
      <hr />
      <div className="r-line"><span>Subtotal</span><span>{formatBRL(r.subtotal)}</span></div>
      {r.discount > 0 && <div className="r-line"><span>Desconto</span><span>− {formatBRL(r.discount)}</span></div>}
      <div className="r-line"><b>TOTAL</b><b>{formatBRL(r.total)}</b></div>
      {(r.payments ?? [{ method: r.method, amount: r.received }]).map((p, i) => (
        <div key={i} className="r-line"><span>{METHOD_LABEL[p.method] ?? p.method}{p.method === 'credito' && r.installments && r.installments > 1 ? ` (${r.installments}x)` : ''}</span><span>{formatBRL(p.method === 'dinheiro' && r.payments ? p.amount + r.change : p.amount)}</span></div>
      ))}
      {r.change > 0 && <div className="r-line"><span>Troco</span><span>{formatBRL(r.change)}</span></div>}
    </div>
  );
}

function sameData<T>(old:T,next:T):T{return JSON.stringify(old)===JSON.stringify(next)?old:next;}
const ProductCard=memo(function ProductCard({product:p,view,add,favorite,starred}:{product:Product,view:'grid'|'list',add:(id:string)=>void,favorite:(id:string)=>void,starred:boolean}){return <article className="card"><button className={'favorite-btn'+(starred?' starred':'')} aria-label={(starred?'Remover dos favoritos ':'Favoritar ')+p.name} aria-pressed={starred} onClick={()=>favorite(p.id)}><Star size={15} fill={starred?'currentColor':'none'}/></button><ProductArt category={p.category} size={view==='grid'?64:36}/><div className="card-info"><h4>{p.name}</h4><span className="muted">{p.detail}</span></div><div className="card-foot"><strong className="price">{formatBRL(p.price)}{p.unit==='kg'&&<small> / kg</small>}</strong><button className="add-btn" aria-label={`Adicionar ${p.name}`} onClick={()=>add(p.id)}><Plus size={16} strokeWidth={3}/></button></div></article>});
