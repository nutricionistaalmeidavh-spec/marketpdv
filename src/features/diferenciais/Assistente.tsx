import { useEffect, useState, type FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { api } from '../../api/client.ts';
import './paineis.css';

const SUGESTOES = ['Qual foi o melhor dia da semana?', 'O que preciso comprar com urgência?', 'Quanto devo de comissão este mês?'];
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const diasAtras = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Assistente opcional: responde perguntas sobre um resumo dos números da loja. */
export function Assistente() {
  const [cfg, setCfg] = useState<{ enabled: boolean; hasKey: boolean; model: string } | null>(null);
  const [q, setQ] = useState('');
  const [hist, setHist] = useState<{ q: string; a: string; erro?: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => void api.get<typeof cfg>('/api/ia').then(setCfg).catch(() => setCfg(null)), []);

  const ask = async (e?: FormEvent, text = q) => {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setQ('');
    try {
      const r = await api.post<{ ok: boolean; text?: string; reason?: string }>('/api/ia/perguntar', { pergunta: text, de: diasAtras(30), ate: hoje() });
      setHist((h) => [...h, { q: text, a: r.ok ? r.text! : r.reason!, erro: !r.ok }]);
    } catch (err) {
      setHist((h) => [...h, { q: text, a: (err as Error).message, erro: true }]);
    } finally {
      setBusy(false);
    }
  };

  if (cfg && !cfg.enabled)
    return (
      <section className="pn">
        <div className="pn-card pn-center">
          <Sparkles size={24} className="pn-accent" />
          <h2>Assistente desligado</h2>
          <p className="muted">É opcional. Quando ligado, envia só um resumo dos números (sem clientes, CPF ou cupons) para o provedor de IA escolhido. Ative em Configurações › Assistente IA.</p>
        </div>
      </section>
    );

  return (
    <section className="pn">
      <header className="pn-head">
        <h2><Sparkles size={18} /> Assistente</h2>
        <p className="muted">Respostas sobre os últimos 30 dias. Ele só orienta: não faz vendas, ajustes nem pedidos.</p>
      </header>
      <div className="pn-card pn-chat" aria-live="polite">
        {hist.length === 0 && (
          <div className="pn-chips">
            {SUGESTOES.map((s) => <button key={s} className="pn-chip" onClick={() => void ask(undefined, s)}>{s}</button>)}
          </div>
        )}
        {hist.map((m, i) => (
          <div key={i} className="pn-msg">
            <p className="pn-q">{m.q}</p>
            <p className={m.erro ? 'pn-error' : 'pn-a'}>{m.a}</p>
          </div>
        ))}
        {busy && <p className="muted">Pensando…</p>}
      </div>
      <form className="pn-row" onSubmit={ask}>
        <input className="pn-input" value={q} maxLength={500} onChange={(e) => setQ(e.target.value)} placeholder="Pergunte sobre vendas, estoque ou comissões" aria-label="Pergunta" />
        <button className="pn-btn" disabled={busy || !q.trim()}>Perguntar</button>
      </form>
    </section>
  );
}
