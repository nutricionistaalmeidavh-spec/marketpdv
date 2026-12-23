// Porta de entrada: primeiro acesso, login e recuperação. Sem servidor local (ex.: `npm run dev`
// sem `npm run server`, ou capturas de tela), a tela de caixa abre em modo local como antes.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { KeyRound, LogIn, ShieldCheck, ShoppingCart, Smartphone } from 'lucide-react';
import { api, ApiError, type SessionUser } from '../api/client.ts';
import {cachedReads} from '../api/read-cache.ts';
import { Modal } from '../components/Modal.tsx';
import { DEMO_PASSWORD, DEMO_PEOPLE } from '../features/edicao/demonstracao.ts';

/** Login de quem aprova aqui na loja, ou um pedido já aprovado pelo celular do dono. */
export type Approval = { username: string; password: string } | { request: string };
export interface Operation { action: string; data: unknown }

export interface Session {
  /** null = modo local, sem servidor. */
  user: SessionUser | null;
  online: boolean;
  logout: () => void;
  /** Abre o diálogo de aprovação; resolve null se o operador desistir. */
  requestApproval: (reason: string, op?: Operation) => Promise<Approval | null>;
}

const SessionContext = createContext<Session>({
  user: null,
  online: false,
  logout: () => {},
  requestApproval: async () => null,
});
export const useSession = () => useContext(SessionContext);

type Stage = 'loading' | 'offline' | 'unavailable' | 'setup' | 'login' | 'recover' | 'ready';

export function AuthGate({ children }: { children: ReactNode }) {
  const [stage, setStage] = useState<Stage>('loading');
  const [demo, setDemo] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [approval, setApproval] = useState<{ reason: string; op?: Operation; resolve: (a: Approval | null) => void } | null>(null);

  const refresh = useCallback(async () => {
    cachedReads.invalidate();
    try {
      const s = await api.get<{ setup: boolean; user: SessionUser | null; demo?: boolean }>('/api/auth/status');
      setUser(s.user); setDemo(!!s.demo);
      setStage(s.setup ? 'setup' : s.user ? 'ready' : 'login');
    } catch (e) {
      // Demonstração (?demo=1) e Vite sem servidor seguem em modo local.
      setUser(null);
      setStage(e instanceof ApiError && e.status !== 0 && e.status !== 404 && e.status < 500 ? 'login' : 'unavailable');
    }
  }, []);

  useEffect(() => {
    if (new URLSearchParams(location.search).has('demo')) setStage('offline');
    else void refresh();
  }, [refresh]);

  const logout=useCallback(()=>void api.post('/api/auth/logout').finally(()=>(cachedReads.invalidate(),setUser(null),setStage('login'))),[]);
  const requestApproval=useCallback((reason:string,op?:Operation)=>new Promise<Approval|null>(resolve=>setApproval({reason,op,resolve})),[]);
  const online=stage==='ready';
  const session=useMemo<Session>(()=>({user,online,logout,requestApproval}),[user,online,logout,requestApproval]);

  if (stage === 'loading') return <div className="auth-screen" aria-busy="true" />;
  if (stage === 'unavailable') return <AuthCard title="Servidor indisponível" subtitle="Nenhuma operação será registrada até o servidor local voltar." icon={<ShieldCheck size={20} />}><button className="btn primary" onClick={() => void refresh()}>Tentar novamente</button></AuthCard>;
  if (stage === 'setup') return <SetupScreen onDone={refresh} />;
  if (stage === 'login' && demo) return <DemoScreen onDone={refresh} />;
  if (stage === 'login') return <LoginScreen onDone={refresh} onRecover={() => setStage('recover')} />;
  if (stage === 'recover') return <RecoverScreen onDone={() => setStage('login')} />;

  return (
    <SessionContext.Provider value={session}>
      {children}
      {demo && <div className="demo-tag" role="note">Demonstração: dados fictícios, apagados ao fechar</div>}
      {approval && (
        <ApprovalDialog
          reason={approval.reason}
          op={approval.op}
          onDone={(a) => {
            approval.resolve(a);
            setApproval(null);
          }}
        />
      )}
    </SessionContext.Provider>
  );
}

function AuthCard(props: { title: string; subtitle: string; icon: ReactNode; children: ReactNode }) {
  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="brand">
          <span className="brand-mark"><ShoppingCart size={20} /></span>
          <div>
            <div className="brand-name">Market<span>PDV</span></div>
            <div className="brand-sub">PDV – Mercado e Conveniência</div>
          </div>
        </div>
        <h1 id="auth-title">{props.icon}{props.title}</h1>
        <p className="muted">{props.subtitle}</p>
        {props.children}
      </section>
    </main>
  );
}

function Field(props: { label: string; name: string; type?: string; autoComplete?: string; autoFocus?: boolean; minLength?: number; hint?: string }) {
  return (
    <div className="field">
      <label htmlFor={'f-' + props.name}>{props.label}</label>
      <div className="input">
        <input
          id={'f-' + props.name}
          name={props.name}
          type={props.type ?? 'text'}
          autoComplete={props.autoComplete}
          autoFocus={props.autoFocus}
          minLength={props.minLength}
          required
          spellCheck={false}
        />
      </div>
      {props.hint && <small className="muted">{props.hint}</small>}
    </div>
  );
}

function useSubmit(fn: (data: Record<string, string>) => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError(null);
    try {
      await fn(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro inesperado');
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, onSubmit };
}

function SetupScreen({ onDone }: { onDone: () => void }) {
  const f = useSubmit(async (d) => {
    if (d.password !== d.confirm) throw new Error('As senhas não conferem');
    await api.post('/api/auth/setup', { name: d.name, username: d.username, password: d.password });
    onDone();
  });
  return (
    <AuthCard title="Primeiro acesso" subtitle="Crie o administrador da loja. Não existe senha padrão." icon={<ShieldCheck size={20} />}>
      <form className="auth-form" onSubmit={f.onSubmit}>
        <Field label="Seu nome" name="name" autoComplete="name" autoFocus />
        <Field label="Login" name="username" autoComplete="username" hint="3 a 40 caracteres: letras minúsculas, números, ponto ou hífen" />
        <Field label="Senha" name="password" type="password" autoComplete="new-password" minLength={12} hint="Mínimo de 12 caracteres" />
        <Field label="Confirme a senha" name="confirm" type="password" autoComplete="new-password" minLength={12} />
        {f.error && <p className="field-error" role="alert">{f.error}</p>}
        <button className="btn primary" disabled={f.busy}><ShieldCheck size={16} />Criar administrador</button>
      </form>
    </AuthCard>
  );
}

function LoginScreen({ onDone, onRecover }: { onDone: () => void; onRecover: () => void }) {
  const f = useSubmit(async (d) => {
    await api.post('/api/auth/login', { username: d.username, password: d.password });
    onDone();
  });
  return (
    <AuthCard title="Entrar" subtitle="Cada operador entra com o próprio login." icon={<LogIn size={20} />}>
      <form className="auth-form" onSubmit={f.onSubmit}>
        <Field label="Login" name="username" autoComplete="username" autoFocus />
        <Field label="Senha" name="password" type="password" autoComplete="current-password" />
        {f.error && <p className="field-error" role="alert">{f.error}</p>}
        <button className="btn primary" disabled={f.busy}><LogIn size={16} />Entrar</button>
        <button type="button" className="link" onClick={onRecover}><KeyRound size={14} />Esqueci a senha (chave de recuperação)</button>
      </form>
    </AuthCard>
  );
}

function DemoScreen({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const enter = async (username: string) => { setBusy(true); setError(''); try { await api.post('/api/auth/login', { username, password: DEMO_PASSWORD }); onDone(); } catch (e) { setError((e as Error).message); setBusy(false); } };
  return (
    <AuthCard title="Demonstração" subtitle="Uma loja fictícia de câmeras, com 45 dias de movimento. Escolha quem você quer ser. Para trocar, saia pelo nome no canto da tela." icon={<LogIn size={20} />}>
      <div className="auth-form">
        {DEMO_PEOPLE.map((p) => <button key={p.username} className="btn demo-person" disabled={busy} onClick={() => void enter(p.username)}><b>{p.label}</b><small>{p.hint}</small></button>)}
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
    </AuthCard>
  );
}

function RecoverScreen({ onDone }: { onDone: () => void }) {
  const [ok, setOk] = useState(false);
  const f = useSubmit(async (d) => {
    if (d.password !== d.confirm) throw new Error('As senhas não conferem');
    await api.post('/api/auth/recover', { username: d.username, code: d.code, password: d.password });
    setOk(true);
  });
  return (
    <AuthCard
      title="Recuperar acesso"
      subtitle="Use a chave de recuperação gerada pelo administrador. Ela vale uma vez só."
      icon={<KeyRound size={20} />}
    >
      {ok ? (
        <div className="auth-form">
          <p role="status">Senha trocada. Entre com a nova senha.</p>
          <button className="btn primary" onClick={onDone}>Ir para o login</button>
        </div>
      ) : (
        <form className="auth-form" onSubmit={f.onSubmit}>
          <Field label="Login" name="username" autoComplete="username" autoFocus />
          <Field label="Chave de recuperação" name="code" autoComplete="off" />
          <Field label="Nova senha" name="password" type="password" autoComplete="new-password" minLength={12} hint="Mínimo de 12 caracteres" />
          <Field label="Confirme a nova senha" name="confirm" type="password" autoComplete="new-password" minLength={12} />
          {f.error && <p className="field-error" role="alert">{f.error}</p>}
          <button className="btn primary" disabled={f.busy}><KeyRound size={16} />Trocar senha</button>
          <button type="button" className="link" onClick={onDone}>Voltar ao login</button>
        </form>
      )}
    </AuthCard>
  );
}

interface Asked { id: string; status: 'pendente' | 'aprovado' | 'recusado' | 'usado' | 'cancelado' | 'vencido'; decidedBy: string; note: string; expiresAt: number }
const ENDED: Record<string, string> = { recusado: 'recusou', vencido: 'O pedido venceu sem resposta.', cancelado: 'O pedido foi cancelado.' };
function ApprovalDialog({ reason, op, onDone }: { reason: string; op?: Operation; onDone: (a: Approval | null) => void }) {
  const [remote, setRemote] = useState(false), [asked, setAsked] = useState<Asked | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), done = useRef(onDone);
  done.current = onDone;
  useEffect(() => { if (op) void api.get<{ on: boolean }>('/api/approvals').then((r) => setRemote(r.on), () => {}); }, [op]);
  const waiting = asked?.status === 'pendente', id = asked?.id;
  useEffect(() => {
    if (!waiting || !id) return;
    let on = true;
    const t = setInterval(() => void api.get<Asked>('/api/approvals?id=' + id).then((r) => { if (on) { setAsked(r); setError(''); } }, (e) => on && setError((e as Error).message)), 2000);
    return () => { on = false; clearInterval(t); };
  }, [waiting, id]);
  useEffect(() => { if (asked?.status === 'aprovado') done.current({ request: asked.id }); }, [asked]);
  const ask = async () => { if (busy) return; setBusy(true); setError(''); try { setAsked(await api.post<Asked>('/api/approvals', op)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const drop = () => { if (waiting) void api.post('/api/approvals/cancel', { id }).catch(() => {}); };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    drop(); onDone({ username: d.username, password: d.password });
  };
  return (
    <Modal
      title="Aprovação necessária"
      onClose={() => { drop(); onDone(null); }}
      footer={<>
        <button className="btn" onClick={() => { drop(); onDone(null); }}>Cancelar</button>
        <button className="btn primary" form="approval-form"><ShieldCheck size={16} />Aprovar</button>
      </>}
    >
      <p>{reason}</p>
      {remote && <div className="approval-remote">
        {waiting ? <p role="status"><b>Esperando o dono responder no celular.</b> O pedido vale até {new Date(asked!.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Deixe esta janela aberta.</p>
          : <>{asked && <p role="status">{asked.status === 'recusado' ? `${asked.decidedBy} ${ENDED.recusado}${asked.note ? `: ${asked.note}` : '.'}` : ENDED[asked.status]}</p>}<button className="btn" disabled={busy} onClick={() => void ask()}><Smartphone size={16} />{asked ? 'Pedir de novo' : 'Pedir pelo celular do dono'}</button></>}
      </div>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <form id="approval-form" className="auth-form" onSubmit={submit}>
        {remote && <p className="muted">Ou aprove aqui na loja:</p>}
        <Field label="Login de quem aprova" name="username" autoComplete="off" />
        <Field label="Senha" name="password" type="password" autoComplete="off" />
      </form>
    </Modal>
  );
}
