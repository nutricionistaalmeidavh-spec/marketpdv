import { useMemo, useState } from 'react';
import { Banknote, Check, CreditCard, Diamond, NotebookPen, Plus, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal.tsx';
import { formatBRL, parseBRL } from '../../domain/money.ts';
import { addDays, localDate } from '../shared/rules.ts';
import { METHOD_LABEL, type PayMethod } from '../cash/shift.ts';
import { checkout, remaining, type CheckoutResult, type PaymentRow } from './checkout.ts';
import {PointPayment} from './PointPayment.tsx';
import {PixCobranca} from '../diferenciais/PixCobranca.tsx';
import { PixQr } from './PixQr.tsx';
import type { PaymentSettings } from './settings.ts';

const ICON: Record<PayMethod, typeof Banknote> = { dinheiro: Banknote, credito: CreditCard, debito: CreditCard, pix: Diamond, fiado: NotebookPen };
const ORDER: PayMethod[] = ['dinheiro', 'debito', 'credito', 'pix', 'fiado'];

export interface PaymentDialogProps {
  checkoutId?:string;
  total: number;
  initialMethod: PayMethod;
  customer: string;
  settings: PaymentSettings;
  onClose: () => void;
  onConfirm: (r: CheckoutResult) => void | Promise<boolean>;
}

/**
 * Pagamento misto: o operador lança uma ou mais formas (dinheiro, débito, crédito à vista ou
 * parcelado, Pix com QR, fiado) até zerar o restante. Troco só sobre a parte em dinheiro.
 */
export function PaymentDialog({ checkoutId,total, initialMethod, customer, settings, onClose, onConfirm }: PaymentDialogProps) {
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [method, setMethod] = useState<PayMethod>(initialMethod);
  const [amountText, setAmountText] = useState('');
  const [cashText, setCashText] = useState('');
  const [installments, setInstallments] = useState(1);
  const [due, setDue] = useState(() => addDays(localDate(Date.now()), settings.fiadoDays));
  const [busy, setBusy] = useState(false);
  const [pixConfirmed,setPixConfirmed]=useState(0);
  const [charge,setCharge]=useState<number|null>(null);
  const [acquirer,setAcquirer]=useState(settings.defaultAcquirer??'');
  const [cardConfirmed,setCardConfirmed]=useState(false);
  const [pointPaid,setPointPaid]=useState<{amountCents:number,method:string,installments:number}|null>(null);

  const left = remaining(total, rows);
  const typed = amountText.trim() ? parseBRL(amountText) : left;
  const fiadoBlocked = method === 'fiado' && (!customer || customer === 'Consumidor final');
  const cashRow = rows.filter((r) => r.method === 'dinheiro').reduce((n, r) => n + r.amount, 0);
  const plans = settings.fees.creditPlans ?? [];

  const result = useMemo(() => {
    if (left !== 0) return null;
    try {
      const cashReceived = cashRow ? (cashText.trim() ? parseBRL(cashText) ?? -1 : cashRow) : 0;
      return checkout(total, settings.fees, {
        rows,
        cashReceived,
        creditInstallments: rows.some((r) => r.method === 'credito') ? installments : 1,
        applyFees: settings.applyFees,
        fiado: rows.some((r) => r.method === 'fiado') ? { customerId: customer, due } : undefined,
      });
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [left, rows, cashText, cashRow, installments, settings, total, customer, due]);

  function addRow() {
    if (typed === null || typed <= 0 || typed > left || fiadoBlocked) return;
    setRows((r) => [...r, { method, amount: typed }]);
    setAmountText('');
  }

  // Atalho: com uma forma só e nada lançado, "confirmar" lança o restante nela.
  const quick = rows.length === 0 && !amountText.trim() && !fiadoBlocked;
  const effectiveRows = quick ? [{ method, amount: total }] : rows;
  const quickResult = useMemo(() => {
    if (!quick) return null;
    try {
      const cashReceived = method === 'dinheiro' ? (cashText.trim() ? parseBRL(cashText) ?? -1 : total) : 0;
      return checkout(total, settings.fees, {
        rows: effectiveRows,
        cashReceived,
        creditInstallments: method === 'credito' ? installments : 1,
        applyFees: settings.applyFees,
        fiado: method === 'fiado' ? { customerId: customer, due } : undefined,
      });
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [quick, method, cashText, total, settings, installments, customer, due]); // eslint-disable-line react-hooks/exhaustive-deps

  const final = quick ? quickResult : result;
  const ok = final && !('error' in final) ? final : null;
  const err = final && 'error' in final ? final.error : null;
  const showCash = quick ? method === 'dinheiro' : cashRow > 0;
  const showCredit = quick ? method === 'credito' : rows.some((r) => r.method === 'credito');
  const showFiado = quick ? method === 'fiado' : rows.some((r) => r.method === 'fiado');
  const pixAmount = quick ? (method === 'pix' ? total : 0) : rows.filter((r) => r.method === 'pix').reduce((n, r) => n + r.amount, 0);

  const cards=ok?.payments.filter(p=>p.method==='credito'||p.method==='debito')??[];
  const card=cards.length===1?cards[0]:null;
  const cardOk=!cards.length||(settings.point?!!card&&pointPaid?.amountCents===card.amount&&pointPaid.method===card.method&&pointPaid.installments===(card.method==='credito'?installments:1):cardConfirmed);
  async function confirm() {
    if (!ok || busy || (pixAmount>0 && pixConfirmed!==pixAmount && settings.pix) || !cardOk) return;
    setBusy(true);
    try{await onConfirm({...ok,...(cards.length&&!settings.point&&acquirer?{acquirer}:{})});}finally{setBusy(false);}
  }

  return (
    <Modal
      title="Receber pagamento"
      width={560}
      onClose={()=>{if(!busy)onClose()}}
      footer={<>
        <button className="btn" onClick={onClose}>Voltar</button>
        <button className="btn primary" disabled={!ok || busy || (pixAmount>0 && !!settings.pix && pixConfirmed!==pixAmount) || !cardOk} onClick={confirm} data-testid="confirmar-pagamento">
          <Check size={16} />Confirmar e finalizar
        </button>
      </>}
    >
      <div className="pay-total"><span>Total a pagar</span><strong>{formatBRL(ok?.total ?? total)}</strong></div>

      <div className="segmented wide" role="radiogroup" aria-label="Forma de pagamento">
        {ORDER.map((m) => {
          const Icon = ICON[m];
          return (
            <button key={m} role="radio" aria-checked={method === m} className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>
              <Icon size={14} /> {m === 'credito' ? 'Crédito' : m === 'debito' ? 'Débito' : METHOD_LABEL[m]}
            </button>
          );
        })}
      </div>

      <form className="pay-add" onSubmit={(e) => { e.preventDefault(); addRow(); }}>
        <label className="label" htmlFor="valor-forma">Valor em {METHOD_LABEL[method].toLowerCase()}</label>
        <div className="pay-add-row">
          <div className="input">
            <input id="valor-forma" inputMode="decimal" placeholder={formatBRL(left)} value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          </div>
          <button type="submit" className="btn" disabled={typed === null || !typed || typed > left || fiadoBlocked} aria-label="Lançar forma de pagamento">
            <Plus size={14} />Lançar
          </button>
        </div>
        {fiadoBlocked && <span className="field-error" role="alert">Fiado exige cliente cadastrado na venda.</span>}
        {typed !== null && typed > left && <span className="field-error" role="alert">Valor maior que o restante.</span>}
      </form>

      {rows.length > 0 && (
        <ul className="pay-rows" aria-label="Formas lançadas">
          {rows.map((r, i) => (
            <li key={i}>
              <span>{METHOD_LABEL[r.method]}</span>
              <strong>{formatBRL(r.amount)}</strong>
              <button className="icon-btn danger" aria-label={`Remover ${METHOD_LABEL[r.method]}`} onClick={() => setRows((x) => x.filter((_, k) => k !== i))}><Trash2 size={14} /></button>
            </li>
          ))}
          <li className={left ? 'left' : 'done'}><span>{left ? 'Restante' : 'Pago'}</span><strong>{formatBRL(left)}</strong><span /></li>
        </ul>
      )}

      {showCash && (
        <div>
          <label className="label" htmlFor="recebido">Dinheiro entregue pelo cliente</label>
          <div className="input big">
            <Banknote size={18} />
            <input id="recebido" inputMode="decimal" placeholder={formatBRL(quick ? total : cashRow)} value={cashText} onChange={(e) => setCashText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && confirm()} />
          </div>
          <p className="troco">{ok ? <>Troco: <b data-testid="troco">{formatBRL(ok.change)}</b></> : null}</p>
        </div>
      )}

      {showCredit && (
        <div>
          <label className="label" htmlFor="parcelas">Parcelas no crédito</label>
          <div className="input select">
            <select id="parcelas" value={installments} onChange={(e) => setInstallments(Number(e.target.value))}>
              <option value={1}>À vista</option>
              {plans.map((p) => <option key={p.installments} value={p.installments}>{p.installments}x</option>)}
            </select>
          </div>
          {ok?.cardPlan && <p className="hint">{ok.cardPlan.installments}x de {formatBRL(Math.round(ok.cardPlan.gross / ok.cardPlan.installments))}</p>}
          <p className="hint">Passe o cartão na maquininha e confirme aqui quando aprovar.</p>
        </div>
      )}

      {pixAmount>0&&settings.pix&&settings.pixDynamic&&checkoutId&&<>
        {charge===null?<button className="btn" onClick={()=>setCharge(pixAmount)}>Gerar cobrança Pix</button>:<PixCobranca key={checkoutId} saleId={checkoutId} amountCents={charge} onPaid={()=>setPixConfirmed(charge)} onManualConfirm={()=>{}}/>}
        {charge!==null&&charge!==pixAmount&&<p role="alert">O valor do Pix mudou. Restabeleça o valor da cobrança original.</p>}
      </>}
      {pixAmount>0&&settings.pix&&!settings.pixDynamic&&<><PixQr config={settings.pix} amount={pixAmount}/><label><input type="checkbox" checked={pixConfirmed===pixAmount} onChange={e=>setPixConfirmed(e.target.checked?pixAmount:0)}/> Conferi o Pix no banco</label></>}
      {pixAmount > 0 && !settings.pix && <p className="field-error">Cadastre a chave Pix da loja em Configurações.</p>}

      {cards.length>0&&!settings.point&&!!settings.acquirers?.length&&<label>Adquirente<select aria-label="Adquirente" value={acquirer} onChange={e=>{setAcquirer(e.target.value);setCardConfirmed(false)}}>{settings.acquirers.map(a=><option key={a} value={a}>{a}</option>)}</select></label>}
      {cards.length>0&&!settings.point&&<label><input type="checkbox" checked={cardConfirmed} onChange={e=>setCardConfirmed(e.target.checked)}/> Conferi a aprovação na maquininha</label>}
      {settings.point&&card&&checkoutId&&<PointPayment id={checkoutId} amount={card.amount} method={card.method as 'credito'|'debito'} installments={card.method==='credito'?installments:1} onApproved={setPointPaid}/>}
      {settings.point&&cards.length>1&&<p role="alert">Point aceita uma modalidade de cartão por venda; combine com dinheiro/Pix/fiado.</p>}
      {showFiado && (
        <div>
          <label className="label" htmlFor="vencimento">Vencimento do fiado ({customer})</label>
          <div className="input"><input id="vencimento" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></div>
        </div>
      )}

      {err && <p className="field-error" role="alert">{err}</p>}
    </Modal>
  );
}
