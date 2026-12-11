import { useEffect, useState } from 'react';
import { BadgeCheck, KeyRound } from 'lucide-react';
import { Section } from './ui.tsx';

interface Status {
  mode: 'livre' | 'ativa' | 'avaliacao' | 'expirada' | 'revogada';
  usable: boolean;
  email?: string;
  daysLeft?: number;
  clockWarning?: boolean;
}

const TITLE: Record<Status['mode'], string> = {
  livre: 'Modo desenvolvimento',
  ativa: 'Licença ativa',
  avaliacao: 'Período de avaliação',
  expirada: 'Avaliação encerrada',
  revogada: 'Licença revogada',
};

/** Ativação pela Central ArtiSys: e-mail + código de 6 dígitos. A validação é offline depois de ativar. */
export function Licenca({ notify }: { notify: (msg: string, error?: boolean) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [offline, setOffline] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/licenca', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setStatus)
      .catch(() => setOffline(true));
  }, []);

  async function activate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/licenca/ativar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? 'Não foi possível ativar.');
      setStatus(body);
      notify('Licença ativada. O MarketPDV funciona offline a partir de agora.');
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="g-grid">
      <Section title="Licença do MarketPDV" className="span-3 licenca">
        {offline ? (
          <p className="hint">O servidor local não está rodando nesta janela (navegador ou demonstração). A licença é verificada pelo aplicativo instalado.</p>
        ) : !status ? (
          <p className="muted">Consultando…</p>
        ) : (
          <div className={'lic-status ' + status.mode}>
            {status.mode === 'ativa' ? <BadgeCheck size={28} /> : <KeyRound size={28} />}
            <div>
              <strong>{TITLE[status.mode]}</strong>
              <p className="muted">
                {status.mode === 'ativa' && 'Vinculada a ' + status.email + '. Funciona sem internet; a Central é consultada de vez em quando e falha de rede nunca bloqueia.'}
                {status.mode === 'avaliacao' && 'Faltam ' + status.daysLeft + ' dia(s). Ative com o e-mail da compra e o código enviado pela Central ArtiSys.'}
                {status.mode === 'expirada' && (status.clockWarning ? 'O relógio do computador voltou no tempo. Corrija a data e a hora do Windows ou ative a licença.' : 'Ative a licença para continuar vendendo. Seus dados estão preservados.')}
                {status.mode === 'revogada' && 'A Central informou que esta licença foi revogada. Fale com o suporte ArtiSys.'}
                {status.mode === 'livre' && 'Licença não exigida nesta compilação.'}
              </p>
            </div>
          </div>
        )}
        {status && status.mode !== 'ativa' && status.mode !== 'livre' && (
          <form className="form inline-form" onSubmit={activate}>
            <label className="f">E-mail da compra<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
            <label className="f">Código (6 dígitos)<input required inputMode="numeric" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>
            <button className="btn primary" disabled={busy || code.length !== 6}>Ativar</button>
          </form>
        )}
      </Section>
    </div>
  );
}
