// Área de Gestão (P2): painel, contas, conciliação, DRE, relatórios e licença. Abre em #/gestao.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './gestao.css';
import { ArrowLeft, BadgeCheck, ChartNoAxesColumn, FileText, HelpCircle, Landmark, LayoutDashboard, ShoppingBasket, Wallet } from 'lucide-react';
import { RuleError } from '../financeiro/erros.ts';
import { buildDre } from '../financeiro/dre.ts';
import type { BankState } from '../financeiro/ofx.ts';
import { Onboarding } from '../onboarding/Onboarding.tsx';
import { Contas, type Mutate } from './Contas.tsx';
import { Conciliacao } from './Conciliacao.tsx';
import { Licenca } from './Licenca.tsx';
import { Painel } from './Painel.tsx';
import { PeriodPicker, presetPeriod, type Preset } from './Periodo.tsx';
import { DreView, Relatorios } from './Relatorios.tsx';
import { isDemo, loadFinance, loadProgress, loadSales, saveFinance, saveProgress, today as getToday } from './store.ts';

const TABS = [
  { id: 'painel', label: 'Painel', icon: LayoutDashboard },
  { id: 'contas', label: 'Contas', icon: Wallet },
  { id: 'conciliacao', label: 'Conciliação', icon: Landmark },
  { id: 'dre', label: 'DRE', icon: FileText },
  { id: 'relatorios', label: 'Relatórios', icon: ChartNoAxesColumn },
  { id: 'licenca', label: 'Licença', icon: BadgeCheck },
] as const;
type Tab = (typeof TABS)[number]['id'];

const USER = 'local';

function tabFromHash(): Tab {
  const t = location.hash.split('/')[2];
  return (TABS.some((x) => x.id === t) ? t : 'painel') as Tab;
}

export default function GestaoApp() {
  const today = useMemo(getToday, []);
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [state, setState] = useState<BankState>(loadFinance);
  const stateRef = useRef(state);
  const [sales] = useState(loadSales);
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

  const go = useCallback((t: string) => {
    location.hash = '#/gestao/' + t;
  }, []);
  const notify = useCallback((msg: string, error = false) => setToast({ msg, error }), []);

  /** Aplica um comando numa cópia do estado; erro de regra vira aviso e não altera nada. */
  const mutate: Mutate = useCallback((fn, ok) => {
    const draft = structuredClone(stateRef.current);
    try {
      fn(draft);
    } catch (e) {
      setToast({ msg: e instanceof RuleError || e instanceof Error ? e.message : 'Operação não concluída', error: true });
      return false;
    }
    stateRef.current = draft;
    setState(draft);
    saveFinance(draft);
    if (ok) setToast({ msg: typeof ok === 'function' ? ok() : ok });
    return true;
  }, []);

  const dre = useMemo(() => buildDre({ sales, accounts: state.accounts, period }), [sales, state.accounts, period]);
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
          {TABS.map(({ id, label, icon: Icon }) => (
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
          <a className="btn" href={isDemo() ? './?demo=1' : './'}><ArrowLeft size={15} />Voltar ao caixa</a>
        </div>
      </header>

      <main className="g-main">
        <div className="g-head">
          <h1>{current.label}</h1>
          {showPeriod && (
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
        {!progress.dismissed && tab !== 'licenca' && (
          <Onboarding facts={facts} onGo={go} onDismiss={() => setProgress((p) => ({ ...p, dismissed: true }))} />
        )}

        {tab === 'painel' && <Painel sales={sales} accounts={state.accounts} period={period} today={today} go={go} />}
        {tab === 'contas' && <Contas state={state} today={today} mutate={mutate} />}
        {tab === 'conciliacao' && <Conciliacao state={state} mutate={mutate} />}
        {tab === 'dre' && <DreView dre={dre} period={period} />}
        {tab === 'relatorios' && (
          <Relatorios sales={sales} accounts={state.accounts} period={period} notify={notify} onExported={() => setProgress((p) => ({ ...p, exported: true }))} />
        )}
        {tab === 'licenca' && <Licenca notify={notify} />}
      </main>

      {toast && (
        <div className={'toast' + (toast.error ? ' error' : '')} role={toast.error ? 'alert' : 'status'}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}
