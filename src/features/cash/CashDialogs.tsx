import { useCallback, useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Lock, LockOpen, Wallet } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { formatBRL, parseBRL } from '../../domain/money.ts';
import { api, command, newCommandId } from '../../api/client.ts';
import { COUNTED_METHODS, countCash, DENOMINATIONS, METHOD_LABEL, type Denomination, type PayMethod } from './shift.ts';

export interface ShiftInfo {
  shift: { id: string; opening: number; openedAt: number; blind: boolean } | null;
  summary?: {
    blind: boolean;
    sales: number;
    supplies: number;
    withdrawals: number;
    byMethod?: Record<PayMethod, number>;
    expectedCash?: number;
  };
}

/** Turno do operador logado (servidor local). `null` enquanto carrega ou sem servidor. */
export function useShift(online: boolean) {
  const [info, setInfo] = useState<ShiftInfo | null>(null);
  const refresh = useCallback(async () => {
    if (!online) { setInfo(null); return; }
    try {
      setInfo(await api.get<ShiftInfo>('/api/cash/current'));
    } catch {
      setInfo(null);
    }
  }, [online]);
  useEffect(() => { void refresh(); }, [refresh]);
  return { info, refresh };
}

const money = (text: string) => (text.trim() ? parseBRL(text) : 0);

export function OpenShiftDialog({ operator, onOpened, onLogout }: { operator: string; onOpened: () => void; onLogout: () => void }) {
  const [text, setText] = useState('');
  const [blind, setBlind] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [id] = useState(newCommandId);
  const value = money(text);
  async function submit() {
    if (value === null || busy) return;
    setBusy(true);
    try {
      await command('cash.open', { opening: value, blind }, id);
      onOpened();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Abrir caixa"
      onClose={() => {}}
      footer={<>
        <button className="btn" onClick={onLogout}>Sair</button>
        <button className="btn primary" disabled={value === null || busy} onClick={submit}><LockOpen size={16} />Abrir caixa</button>
      </>}
    >
      <p>Operador: <b>{operator}</b>. Conte o dinheiro da gaveta e informe o fundo de troco.</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="label" htmlFor="fundo">Fundo de troco</label>
        <div className="input big"><Wallet size={18} /><input id="fundo" data-autofocus inputMode="decimal" placeholder={formatBRL(0)} value={text} onChange={(e) => setText(e.target.value)} /></div>
        <label className="check"><input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} /> Fechamento cego (o operador não vê o valor esperado)</label>
      </form>
      {value === null && <p className="field-error">Valor inválido</p>}
      {error && <p className="field-error" role="alert">{error}</p>}
    </Modal>
  );
}

export function CashMoveDialog({ kind, onDone, onClose }: { kind: 'suprimento' | 'sangria'; onDone: (msg: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [reason, setReason] = useState(kind === 'sangria' ? 'Retirada para o cofre' : 'Reforço de troco');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [id] = useState(newCommandId);
  const value = money(text);
  const ok = value !== null && value > 0 && reason.trim().length > 0;
  async function submit() {
    if (!ok || busy) return;
    setBusy(true);
    try {
      await command('cash.move', { kind, amount: value, reason }, id);
      onDone(`${kind === 'sangria' ? 'Sangria' : 'Suprimento'} de ${formatBRL(value!)} registrado`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  const Icon = kind === 'sangria' ? ArrowUpFromLine : ArrowDownToLine;
  return (
    <Modal
      title={kind === 'sangria' ? 'Sangria (retirada)' : 'Suprimento (entrada de troco)'}
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Voltar</button><button className="btn primary" disabled={!ok || busy} onClick={submit}><Icon size={16} />Registrar</button></>}
    >
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="label" htmlFor="mov-valor">Valor</label>
        <div className="input big"><input id="mov-valor" data-autofocus inputMode="decimal" placeholder={formatBRL(0)} value={text} onChange={(e) => setText(e.target.value)} /></div>
        <label className="label" htmlFor="mov-motivo">Motivo</label>
        <div className="input"><input id="mov-motivo" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
      </form>
      {error && <p className="field-error" role="alert">{error}</p>}
    </Modal>
  );
}

interface CloseResult { counted: number; expected: number; difference: number; reconciliation: { method: PayMethod; counted: number; expected: number; difference: number }[] | null }

/** Fechamento: contagem por cédula/moeda; no cego, informa também cartão e Pix sem ver o esperado. */
export function CloseShiftDialog({ info, onClosed, onClose }: { info: ShiftInfo; onClosed: () => void; onClose: () => void }) {
  const [qty, setQty] = useState<Record<number, string>>({});
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CloseResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [id] = useState(newCommandId);
  const blind = info.summary?.blind ?? false;
  const rows: Denomination[] = DENOMINATIONS.map((value) => ({ value, qty: Number(qty[value] || 0) })).filter((r) => r.qty > 0);
  let counted = 0;
  let countError: string | null = null;
  try { counted = countCash(rows); } catch (e) { countError = (e as Error).message; }
  const others = COUNTED_METHODS.filter((m) => m !== 'dinheiro');
  const otherValues = Object.fromEntries(others.map((m) => [m, money(counts[m] ?? '')]));
  const ok = !countError && (!blind || others.every((m) => otherValues[m] !== null));

  async function submit() {
    if (!ok || busy) return;
    setBusy(true);
    try {
      const r = await command<CloseResult>(
        'cash.close',
        { counted, denominations: rows, note, ...(blind ? { counts: otherValues } : {}) },
        id,
      );
      setResult(r);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  if (result)
    return (
      <Modal title="Caixa fechado" onClose={onClosed} footer={<button className="btn primary" data-autofocus onClick={onClosed}>Concluir</button>}>
        <dl className="close-summary">
          <div><dt>Contado em dinheiro</dt><dd>{formatBRL(result.counted)}</dd></div>
          <div><dt>Esperado</dt><dd>{formatBRL(result.expected)}</dd></div>
          <div className={result.difference ? 'diff bad' : 'diff'}><dt>Diferença</dt><dd data-testid="diferenca">{formatBRL(result.difference)}</dd></div>
          {result.reconciliation?.filter((r) => r.method !== 'dinheiro').map((r) => (
            <div key={r.method}><dt>{METHOD_LABEL[r.method]}</dt><dd>{formatBRL(r.counted)} / {formatBRL(r.expected)}</dd></div>
          ))}
        </dl>
      </Modal>
    );

  return (
    <Modal
      title="Fechar caixa"
      width={560}
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Voltar</button><button className="btn danger" disabled={!ok || busy} onClick={submit}><Lock size={16} />Fechar caixa</button></>}
    >
      {!blind && info.summary?.expectedCash !== undefined && (
        <p>Dinheiro esperado na gaveta: <b>{formatBRL(info.summary.expectedCash)}</b> ({info.summary.sales} vendas)</p>
      )}
      {blind && <p>Fechamento cego: conte a gaveta e os comprovantes. O sistema mostra a diferença depois de fechar.</p>}
      <div className="denoms" role="group" aria-label="Contagem por cédula e moeda">
        {DENOMINATIONS.map((v) => (
          <label key={v}>
            <span>{formatBRL(v)}</span>
            <input inputMode="numeric" aria-label={`Quantidade de ${formatBRL(v)}`} value={qty[v] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [v]: e.target.value.replace(/\D/g, '') }))} />
          </label>
        ))}
      </div>
      <p className="pay-total"><span>Total contado</span><strong data-testid="contado">{formatBRL(counted)}</strong></p>
      {blind && others.map((m) => (
        <div key={m}>
          <label className="label" htmlFor={`conta-${m}`}>{METHOD_LABEL[m]} (comprovantes)</label>
          <div className="input"><input id={`conta-${m}`} inputMode="decimal" placeholder={formatBRL(0)} value={counts[m] ?? ''} onChange={(e) => setCounts((c) => ({ ...c, [m]: e.target.value }))} /></div>
        </div>
      ))}
      <label className="label" htmlFor="obs">Observação</label>
      <div className="input"><input id="obs" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {countError && <p className="field-error">{countError}</p>}
      {error && <p className="field-error" role="alert">{error}</p>}
    </Modal>
  );
}
