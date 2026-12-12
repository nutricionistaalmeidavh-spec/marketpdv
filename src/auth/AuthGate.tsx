// Porta de entrada: primeiro acesso, login e recuperação. Sem servidor local (ex.: `npm run dev`
// sem `npm run server`, ou capturas de tela), a tela de caixa abre em modo local como antes.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { KeyRound, LogIn, ShieldCheck, ShoppingCart } from 'lucide-react';
import { api, ApiError, type SessionUser } from '../api/client.ts';
import {cachedReads} from '../api/read-cache.ts';
import { Modal } from '../components/Modal.tsx';

export interface Approval {
  username: string;
  password: string;
}

export interface Session {
  /** null = modo local, sem servidor. */
  user: SessionUser | null;
  online: boolean;
  logout: () => void;
  /** Abre o diálogo de aprovação; resolve null se o operador desistir. */
  requestApproval: (reason: string) => Promise<Approval | null>;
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
  const [user, setUser] = useState<SessionUser | null>(null);
  const [approval, setApproval] = useState<{ reason: string; resolve: (a: Approval | null) => void } | null>(null);

  const refresh = useCallback(async () => {
    cachedReads.invalidate();
    try {
      const s = await api.get<{ setup: boolean; user: SessionUser | null }>('/api/auth/status');
      setUser(s.user);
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
  const requestApproval=useCallback((reason:string)=>new Promise<Approval|null>(resolve=>setApproval({reason,resolve})),[]);
  const online=stage==='ready';
  const session=useMemo<Session>(()=>({user,online,logout,requestApproval}),[user,online,logout,requestApproval]);

  if (stage === 'loading') return <div className="auth-screen" aria-busy="true" />;
  if (stage === 'unavailable') return <AuthCard title="Servidor indisponível" subtitle="Nenhuma operação será registrada até o servidor local voltar." icon={<ShieldCheck size={20} />}><button className="btn primary" onClick={() => void refresh()}>Tentar novamente</button></AuthCard>;
  if (stage === 'setup') return <SetupScreen onDone={refresh} />;
  if (stage === 'login') return <LoginScreen onDone={refresh} onRecover={() => setStage('recover')} />;
  if (stage === 'recover') return <RecoverScreen onDone={() => setStage('login')} />;

  return (
    <SessionContext.Provider value={session}>
      {children}
      {approval && (
        <ApprovalDialog
          reason={approval.reason}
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

function ApprovalDialog({ reason, onDone }: { reason: string; onDone: (a: Approval | null) => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    onDone({ username: d.username, password: d.password });
  };
  return (
    <Modal
      title="Aprovação necessária"
      onClose={() => onDone(null)}
      footer={<>
        <button className="btn" onClick={() => onDone(null)}>Cancelar</button>
        <button className="btn primary" form="approval-form"><ShieldCheck size={16} />Aprovar</button>
      </>}
    >
      <form id="approval-form" className="auth-form" onSubmit={submit}>
        <p>{reason}</p>
        <Field label="Login de quem aprova" name="username" autoComplete="off" />
        <Field label="Senha" name="password" type="password" autoComplete="off" />
      </form>
    </Modal>
  );
}
