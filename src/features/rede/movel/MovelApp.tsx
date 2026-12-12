import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ClipboardList, LogOut, Minus, Plus, Search, ShieldAlert, Smartphone, Wifi, WifiOff } from 'lucide-react';
import { api, ApiError, brl, getToken, qty, queue, setToken, type Lookup, type Me } from './api.ts';
import { Scanner } from './Scanner.tsx';
import { connectRealtime, type Status } from '../realtime-client.ts';

type Tab = 'consulta' | 'inventario';

export function MovelApp() {
  const [token, setTok] = useState(getToken());
  const [me, setMe] = useState<Me | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('conectando');
  const [tab, setTab] = useState<Tab>('consulta');
  const [revision, setRevision] = useState(0);

  const loadMe = useCallback(async () => {
    try {
      const current=await api.me();if(current.device.role==='caixa'){location.assign('/caixa');return;}setMe(current);
      setFatal(null);
    } catch (e) {
      if ((e as ApiError).status === 401) {
        setToken(null);
        setTok(null);
      } else setFatal((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (token) void loadMe();
  }, [token, loadMe]);

  useEffect(() => {
    if (!token || !me) return;
    const rt = connectRealtime({
      url: `wss://${location.host}/ws/${me.device.role}`,
      token,
      onStatus: (s) => {
        setStatus(s);
        if (s === 'online' && me.user) void queue.flush().catch(e=>setFatal('Contagens pendentes: '+e.message));
        if (s === 'revogado') {
          setToken(null);
          setTok(null);
        }
      },
      onChange: (topics) => {
        if (topics === 'tudo' || topics.some((t) => t === 'estoque' || t === 'precos' || t === 'produtos')) setRevision((r) => r + 1);
      },
    });
    const online = () => rt.retryNow();
    addEventListener('online', online);
    return () => {
      removeEventListener('online', online);
      rt.stop();
    };
  }, [token, me]);

  if (!token) return <Pairing onPaired={(t) => (setToken(t), setTok(t))} />;
  if (fatal) return <Shell><p className="mv-error">{fatal}</p><button className="mv-btn" onClick={loadMe}>Tentar de novo</button></Shell>;
  if (!me) return <Shell><p className="muted">Conectando ao caixa…</p></Shell>;

  return (
    <Shell
      right={
        <span className={'mv-status ' + status} title={status}>
          {status === 'online' ? <Wifi size={16} /> : <WifiOff size={16} />}
          {status === 'online' ? 'Online' : status === 'revogado' ? 'Revogado' : 'Reconectando'}
        </span>
      }
    >
      <p className="mv-device"><Smartphone size={14} /> {me.device.name}</p>
      <nav className="mv-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'consulta'} onClick={() => setTab('consulta')}><Search size={16} /> Consulta</button>
        {me.device.role === 'movel' && (
          <button role="tab" aria-selected={tab === 'inventario'} onClick={() => setTab('inventario')}><ClipboardList size={16} /> Inventário</button>
        )}
      </nav>
      {tab === 'consulta' ? <Consulta revision={revision} /> : <Inventario me={me} onLogin={loadMe} />}
    </Shell>
  );
}

function Shell({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mv-app">
      <header className="mv-top">
        <strong>MarketPDV <span>Móvel</span></strong>
        {right}
      </header>
      <main className="mv-main">{children}</main>
    </div>
  );
}

function Pairing({ onPaired }: { onPaired: (token: string) => void }) {
  const code = new URLSearchParams(location.hash.slice(1)).get('parear');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.pair(code, pin);
      history.replaceState(null, '', location.pathname); // tira o código da barra de endereço
      onPaired(r.token);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell>
      <div className="mv-card mv-center">
        <Smartphone size={32} className="mv-accent" />
        <h1>Parear este aparelho</h1>
        {code ? (
          <form onSubmit={submit} className="mv-form">
            <label>
              Digite o PIN que aparece na tela do caixa
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                className="mv-pin"
                autoFocus
              />
            </label>
            {error && <p className="mv-error">{error}</p>}
            <button className="mv-btn" disabled={pin.length !== 6 || busy}>{busy ? 'Pareando…' : 'Parear'}</button>
          </form>
        ) : (
          <p className="muted">No computador do caixa, abra <b>Configurações › Dispositivos</b>, toque em <b>Parear celular</b> e leia o QR com a câmera deste aparelho.</p>
        )}
      </div>
    </Shell>
  );
}

function Consulta({ revision }: { revision: number }) {
  const [code, setCode] = useState('');
  const [last, setLast] = useState<string | null>(null);
  const [item, setItem] = useState<Lookup | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const find = useCallback(async (c: string) => {
    if (!c.trim()) return;
    setLast(c.trim());
    setError(null);
    try {
      setItem(await api.lookup(c.trim()));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  // Preço ou estoque mudou em outro caixa: atualiza o que está na tela.
  useEffect(() => {
    if (last && revision) void find(last);
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="mv-section">
      <form className="mv-search" onSubmit={(e) => (e.preventDefault(), void find(code), setCode(''))}>
        <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" placeholder="Código de barras ou código interno" aria-label="Código do produto" />
        <button className="mv-btn" aria-label="Consultar"><Search size={18} /></button>
      </form>
      <Scanner onCode={find} />
      {error && <p className="mv-error">{error}</p>}
      {item === null && <p className="mv-card muted">Produto não encontrado para {last}.</p>}
      {item && (
        <article className="mv-card mv-product">
          <h2>{item.name}</h2>
          <p className="mv-price">{brl(item.price)}<small>/{item.unit}</small></p>
          <dl>
            <dt>Estoque</dt>
            <dd className={item.low ? 'low' : ''}>{item.stockMilli == null ? '—' : qty(item.stockMilli, item.unit)}{item.low && <span className="mv-badge">abaixo do mínimo</span>}</dd>
            <dt>Mínimo</dt>
            <dd>{item.minMilli == null ? '—' : qty(item.minMilli, item.unit)}</dd>
          </dl>
        </article>
      )}
    </section>
  );
}

interface Linha {
  product: Lookup;
  milli: number;
}

function Inventario({ me, onLogin }: { me: Me; onLogin: () => void }) {
  const SESSION_KEY = 'marketpdv:movel:inventario';
  const [sessionId, setSessionId] = useState<string | null>(localStorage.getItem(SESSION_KEY));
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, setPending] = useState(queue.all().length);
  const [result, setResult] = useState<{ diffs: { productId: string; diffMilli: number }[]; naoContados: string[] } | null>(null);
  const names = useRef(new Map<string, string>());

  if (!me.user) return <Login onDone={onLogin} />;

  const abrir = async () => {
    const r = await api.command<{ id: string }>('inventario.abrir', { kind: 'inventario' });
    localStorage.setItem(SESSION_KEY, r.result.id);
    setSessionId(r.result.id);
    setLinhas([]);
    setResult(null);
  };

  const contar = async (code: string, milli = 1000) => {
    setMsg(null);
    let p: Lookup | null;
    try {
      p = await api.lookup(code);
    } catch (e) {
      return setMsg((e as Error).message);
    }
    if (!p) return setMsg('Produto não encontrado: ' + code);
    names.current.set(p.id, p.name);
    const pend = { commandId: crypto.randomUUID(), action: 'inventario.contar', data: { sessionId, productId: p.id, qtyMilli: milli, mode: 'somar' } };
    try { queue.push(pend); setPending(queue.all().length); } catch(e) { return setMsg((e as Error).message); }
    setLinhas((ls) => {
      const i = ls.findIndex((l) => l.product.id === p!.id);
      if (i < 0) return [{ product: p!, milli }, ...ls];
      const copy = [...ls];
      copy[i] = { ...copy[i], milli: copy[i].milli + milli };
      return copy;
    });
    try { await queue.flush(); } catch(e) { setMsg((e as Error).message); }
    finally { setPending(queue.all().length); }
  };

  const fechar = async () => {
    try { await queue.flush(); } catch(e) { return setMsg((e as Error).message); }
    setPending(queue.all().length);
    if (queue.all().length) return setMsg('Ainda há contagens sem enviar. Volte ao Wi-Fi da loja.');
    try {
      const r = await api.command<typeof result>('inventario.fechar', { sessionId });
      setResult(r.result);
      localStorage.removeItem(SESSION_KEY);
      setSessionId(null);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  return (
    <section className="mv-section">
      <p className="mv-user">
        {me.user.name}
        <button className="mv-link" onClick={() => api.logout().then(onLogin)}><LogOut size={14} /> Sair</button>
      </p>
      {!sessionId ? (
        <div className="mv-card mv-center">
          <ClipboardList size={28} className="mv-accent" />
          <p>Conte a prateleira bipando cada item. As diferenças viram ajuste de estoque quando você encerrar.</p>
          <button className="mv-btn" onClick={abrir}>Começar contagem</button>
          {result && (
            <div className="mv-result">
              <h3>Contagem encerrada</h3>
              <p>{result.diffs.filter((d) => d.diffMilli !== 0).length} produto(s) com diferença.</p>
              {result.naoContados.length > 0 && <p className="mv-warn"><ShieldAlert size={14} /> {result.naoContados.length} produto(s) do estoque não foram contados e ficaram como estavam.</p>}
            </div>
          )}
        </div>
      ) : (
        <>
          <form className="mv-search" onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void contar(String(f.get('code')));
            e.currentTarget.reset();
          }}>
            <input name="code" inputMode="numeric" placeholder="Bipe ou digite o código" aria-label="Código do produto" autoFocus />
            <button className="mv-btn" aria-label="Somar 1"><Plus size={18} /></button>
          </form>
          <Scanner onCode={(c) => void contar(c)} />
          {msg && <p className="mv-error">{msg}</p>}
          {pending > 0 && <p className="mv-warn">{pending} contagem(ns) guardada(s) para enviar quando a rede voltar.</p>}
          <ul className="mv-list">
            {linhas.map((l) => (
              <li key={l.product.id}>
                <span>{l.product.name}</span>
                <span className="mv-qty">
                  <button aria-label="Tirar 1" onClick={() => contarId(l, -1)} disabled={l.milli < 1000}><Minus size={14} /></button>
                  <b>{qty(l.milli, l.product.unit)}</b>
                </span>
              </li>
            ))}
          </ul>
          <button className="mv-btn outline" onClick={fechar}>Encerrar contagem</button>
        </>
      )}
    </section>
  );

  function contarId(l: Linha, sign: number) {
    // Corrigir é "definir" o total novo, para não depender da ordem das mensagens.
    const total = Math.max(0, l.milli + sign * 1000);
    const pend = { commandId: crypto.randomUUID(), action: 'inventario.contar', data: { sessionId, productId: l.product.id, qtyMilli: total, mode: 'definir' } };
    try { queue.push(pend); setPending(queue.all().length); } catch(e) { return setMsg((e as Error).message); }
    setLinhas((ls) => ls.map((x) => (x.product.id === l.product.id ? { ...x, milli: total } : x)));
    void queue.flush().catch(e=>setMsg((e as Error).message)).finally(()=>setPending(queue.all().length));
  }
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="mv-card mv-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          await api.login(String(f.get('u')), String(f.get('p')));
          onDone();
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <h2>Entre com seu usuário</h2>
      <p className="muted">Inventário exige login de quem tem permissão de estoque.</p>
      <label>Usuário<input name="u" autoComplete="username" autoCapitalize="none" required /></label>
      <label>Senha<input name="p" type="password" autoComplete="current-password" required /></label>
      {error && <p className="mv-error">{error}</p>}
      <button className="mv-btn">Entrar</button>
    </form>
  );
}
