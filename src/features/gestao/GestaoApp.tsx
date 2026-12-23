// Área de Gestão (P2): painel, contas, conciliação, DRE, relatórios e licença. Abre em #/gestao.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './gestao.css';
import { ArrowLeft, BadgeCheck, ChartNoAxesColumn, FileText, HelpCircle, Landmark, LayoutDashboard, ShoppingBasket, Wallet } from 'lucide-react';
import { api, command, isLanCash,lanToken } from '../../api/client.ts';
import {connectRealtime} from '../rede/realtime-client.ts';
import {invalidateReads} from '../../api/read-cache.ts';
import { useSession } from '../../auth/AuthGate.tsx';
import { buildDre } from '../financeiro/dre.ts';
import type { BankState } from '../financeiro/ofx.ts';
import { Onboarding } from '../onboarding/Onboarding.tsx';
import { Contas, type Mutate } from './Contas.tsx';
import { Conciliacao } from './Conciliacao.tsx';
import { Licenca } from './Licenca.tsx';
import { Painel } from './Painel.tsx';
import { PeriodPicker, presetPeriod, type Preset } from './Periodo.tsx';
import { DreView, Relatorios } from './Relatorios.tsx';
import { previousPeriod } from '../relatorios/analise.ts';
import type { SaleRecord } from '../relatorios/tipos.ts';
import { isDemo, loadFinance, loadProgress, loadSales, saveFinance, saveProgress, today as getToday } from './store.ts';

import { useStore } from '../edicao/useStore.ts';
import {Backups} from './Backups.tsx';
import { announceChange } from '../rede/changes.ts';
import { EDITIONS } from '../edicao/edicao.ts';
import {Operacao} from './Operacao.tsx';
const TABS = [
  { id: 'painel', label: 'Painel', icon: LayoutDashboard },
  { id: 'contas', label: 'Contas', icon: Wallet },
  { id: 'conciliacao', label: 'Conciliação', icon: Landmark },
  { id: 'dre', label: 'DRE', icon: FileText },
  { id: 'relatorios', label: 'Relatórios', icon: ChartNoAxesColumn },
  { id: 'licenca', label: 'Licença', icon: BadgeCheck },
  {id:'separacao',label:'Separação de peças',icon:ShoppingBasket},
  {id:'contratos',label:'Contratos',icon:FileText},
  {id:'notas',label:'Notas fiscais',icon:FileText},
  {id:'vendas',label:'Vendas / estorno',icon:FileText},
  {id:'produtos',label:'Produtos',icon:ShoppingBasket},
  {id:'estoque',label:'Estoque',icon:ShoppingBasket},
  {id:'clientes',label:'Clientes',icon:Wallet},
  {id:'compras',label:'Compras',icon:ShoppingBasket},
  {id:'promocoes',label:'Promoções',icon:ShoppingBasket},
  {id:'sugestao',label:'Sugestão de compras',icon:ChartNoAxesColumn},
  {id:'resultado-os',label:'Lucro das OS',icon:ChartNoAxesColumn},
  {id:'comissoes',label:'Comissões',icon:Wallet},
  {id:'assistente',label:'Assistente',icon:HelpCircle},
  {id:'dispositivos',label:'Rede e dispositivos',icon:LayoutDashboard},
  {id:'usuarios',label:'Pessoas',icon:LayoutDashboard},
  {id:'configuracoes',label:'Configurações',icon:LayoutDashboard},
  {id:'backups',label:'Backup e restauração',icon:FileText},
] as const;
const permissions:Record<string,string>={separacao:'picking',contratos:'finance',notas:'sale',usuarios:'users',painel:'reports',contas:'finance',conciliacao:'finance',dre:'reports',relatorios:'reports',vendas:'reports',produtos:'catalog',estoque:'stock',clientes:'customers',compras:'stock',promocoes:'catalog',sugestao:'stock','resultado-os':'reports',comissoes:'reports',assistente:'reports',dispositivos:'settings',configuracoes:'settings',backups:'backup'};
type Tab = (typeof TABS)[number]['id'];

const USER = 'local';

function tabFromHash(): Tab {
  const t = location.hash.split('/')[2];
  return (TABS.some((x) => x.id === t) ? t : 'painel') as Tab;
}

export default function GestaoApp() {
  const session = useSession();
  const online = session.online;
  const services=EDITIONS[useStore(online).edition].services;
  const perms=useMemo(()=>new Set(session.user?.effectivePermissions??[]),[session.user]);
  useEffect(()=>{if(!online)return;const rt=connectRealtime({url:(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/caixa',token:isLanCash()?lanToken():null,onChange:t=>{invalidateReads(t);announceChange();}});return()=>rt.stop();},[online]);
  const today = useMemo(getToday, []);
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [state, setState] = useState<BankState>(loadFinance);
  const stateRef = useRef(state);
  const [sales, setSales] = useState<SaleRecord[]>(loadSales);
  const [covered, setCovered] = useState<{ date: string; cost: number }[]>([]);
  const [preset, setPreset] = useState<Preset>('mes');
  const [period, setPeriod] = useState(() => presetPeriod('mes', today));
  const [progress, setProgress] = useState(() => loadProgress(USER));
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.error ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => saveProgress(USER, progress), [progress]);
  useEffect(() => {
    if (tab === 'dre' && !progress.visitedDre) setProgress((p) => ({ ...p, visitedDre: true }));
  }, [tab, progress.visitedDre]);

  // Com o servidor local: contas e vendas vêm do SQLite.
  const financeGeneration = useRef(0);
  const reloadFinance = useCallback(async () => {
    const generation = ++financeGeneration.current;
    try {
      const s = await api.get<BankState>('/api/financeiro');
      if (generation !== financeGeneration.current) return;
      stateRef.current = s;
      setState(old=>JSON.stringify(old)===JSON.stringify(s)?old:s);
    } catch (error) {
      if (generation === financeGeneration.current) throw error;
    }
  }, []);
  useEffect(() => {
    if (online && perms.has('finance')) reloadFinance().catch((e) => setToast({ msg: e.message, error: true }));
    return () => { financeGeneration.current++; };
  }, [online,perms,reloadFinance]);
  useEffect(() => {
    if (!online || !perms.has('reports')) return;
    const from = previousPeriod(period).from;
    let current=true;
    api
      .get<{ sales: SaleRecord[]; covered: { date: string; cost: number }[] }>(`/api/relatorios/registros?de=${from}&ate=${period.to}`)
      .then((r) => {if(current){setSales(r.sales);setCovered(r.covered);}})
      .catch((e) => {if(current)setToast({ msg: e.message, error: true });});
    return()=>{current=false};
  }, [online, period,perms]);

  const go = useCallback((t: string) => {
    location.hash = '#/gestao/' + t;
  }, []);
  const notify = useCallback((msg: string, error = false) => setToast({ msg, error }), []);

  /** Online: comando no servidor e recarga. Offline: regra numa cópia do estado local.
   *  Erro de regra vira aviso e não altera nada. */
  const mutate: Mutate = useCallback(
    async (local, remote, ok) => {
      let result;
      try {
        if (online) {
          result = await command<any>(remote.action, remote.data);
          try{await reloadFinance();}catch{setToast({msg:'Operação gravada. Não foi possível atualizar o financeiro; recarregue a tela.',error:true});return result??true;}
        } else {
          const draft = structuredClone(stateRef.current);
          result = local(draft);
          stateRef.current = draft;
          setState(draft);
          saveFinance(draft);
        }
      } catch (e) {
        setToast({ msg: e instanceof Error ? e.message : 'Operação não concluída', error: true });
        return null;
      }
      if (ok) setToast({ msg: typeof ok === 'function' ? ok(result) : ok });
      return result ?? true;
    },
    [online, reloadFinance],
  );

  const dre = useMemo(() => tab==='dre'?buildDre({ sales, accounts: state.accounts, covered, period }):null, [tab,sales, covered, state.accounts, period]);
  const facts = {
    banks: state.banks.length,
    accounts: state.accounts.length,
    bankEntries: state.bankEntries.length,
    sales: sales.length,
    visitedDre: progress.visitedDre,
    exported: progress.exported,
  };
  const showPeriod = tab === 'painel' || tab === 'dre' || tab === 'relatorios';
  const current = TABS.find((t) => t.id === tab)!;
  const extra=TABS.slice(6).some(t=>t.id===tab);const allowed=(!extra&&!online)||(online&&(!permissions[tab]||perms.has(permissions[tab])));

  return (
    <div className="app gestao">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark"><ShoppingBasket size={20} /></div>
          <div>
            <div className="brand-name">Market<span>PDV</span></div>
            <div className="brand-sub">Gestão</div>
          </div>
        </div>
        <nav className="mainnav" aria-label="Gestão">
          {TABS.slice(0,6).filter(t=>(t.id!=='licenca'||!online||perms.has('sale'))).filter(t=>!online||!permissions[t.id]||perms.has(permissions[t.id])).map(({ id, label, icon: Icon }) => (
            <button key={id} className={'nav-item' + (tab === id ? ' active' : '')} aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        </nav>
        <div className="topbar-right">
          {progress.dismissed && (
            <button className="icon-btn" title="Primeiros passos" aria-label="Reabrir primeiros passos" onClick={() => setProgress((p) => ({ ...p, dismissed: false }))}>
              <HelpCircle size={18} />
            </button>
          )}
          {online&&!perms.has('sale')?<button className="btn" onClick={()=>{location.hash='';session.logout();}}>Sair</button>:<a className="btn" href={isDemo() ? './' + location.search : location.pathname}><ArrowLeft size={15} />Voltar ao caixa</a>}
        </div>
      </header>

      <main className="g-main">
        {online&&perms.size>1&&<nav className="op-nav" aria-label="Operação">{[['Operação',['separacao','contratos','notas','vendas','produtos','estoque','clientes','compras','promocoes']],['Análise',['resultado-os','sugestao','comissoes','assistente']],['Administração',['usuarios','dispositivos','configuracoes','backups']]].map(([name,ids])=>{const tabs=TABS.slice(6).filter(t=>(ids as string[]).includes(t.id)&&perms.has(permissions[t.id])&&(!['separacao','contratos','resultado-os'].includes(t.id)||services));return tabs.length?<div className="op-nav-group" key={name as string}><span>{name}</span><div>{tabs.map(t=><button key={t.id} aria-current={tab===t.id?'page':undefined} className={tab===t.id?'btn active':'btn'} onClick={()=>go(t.id)}>{t.label}</button>)}</div></div>:null;})}</nav>}
        <div className="g-head">
          <h1>{current.label}</h1>
          {showPeriod && allowed && (
            <PeriodPicker
              value={period}
              preset={preset}
              today={today}
              onChange={(p, pr) => {
                setPeriod(p);
                setPreset(pr);
              }}
            />
          )}
        </div>
        {isDemo() && <p className="demo-banner">Dados de demonstração (fictícios). Com o servidor local ligado, aqui aparecem as vendas reais do caixa.</p>}
        {allowed && !extra && !progress.dismissed && tab !== 'licenca' && (
          <Onboarding facts={facts} onGo={go} onDismiss={() => setProgress((p) => ({ ...p, dismissed: true }))} />
        )}

        {!allowed&&<p className="hint warn">Área indisponível para este perfil ou sem servidor local.</p>}
        {allowed&&<>
        {extra&&(tab==='backups'?<Backups/>:<Operacao key={tab} tab={tab}/>)}
        {tab === 'painel' && <Painel sales={sales} accounts={state.accounts} period={period} today={today} go={go} />}
        {tab === 'contas' && <Contas state={state} today={today} mutate={mutate} />}
        {tab === 'conciliacao' && <Conciliacao state={state} mutate={mutate} />}
        {tab === 'dre' && dre && <DreView dre={dre} period={period} />}
        {tab === 'relatorios' && (
          <Relatorios covered={covered} sales={sales} accounts={state.accounts} period={period} notify={notify} onExported={() => setProgress((p) => ({ ...p, exported: true }))} />
        )}
        {tab === 'licenca' && <Licenca notify={notify} />}
        </>}
      </main>

      {toast && (
        <div className={'toast' + (toast.error ? ' error' : '')} role={toast.error ? 'alert' : 'status'}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}
