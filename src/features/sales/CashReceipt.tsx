import {useState} from 'react';
import {User} from 'lucide-react';
import {Modal} from '../../components/Modal.tsx';
import {CATALOG_BY_ID as DEMO_CATALOG} from '../../data/catalog.ts';
import {lineSubtotal} from '../../domain/cart.ts';
import {formatBRL} from '../../domain/money.ts';
import {METHOD_LABEL} from '../cash/shift.ts';
import {saleNo,receiptPaymentAmounts,type Receipt} from './cash-state.ts';
export function CustomerDialog({ onClose, onSave }: { onClose: () => void; onSave: (name: string) => void }) {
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

export function ReceiptView({ r }: { r: Receipt }) {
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
      {receiptPaymentAmounts(r).map((p, i) => (
        <div key={i} className="r-line"><span>{METHOD_LABEL[p.method] ?? p.method}{p.method === 'credito' && r.installments && r.installments > 1 ? ` (${r.installments}x)` : ''}</span><span>{formatBRL(p.amount)}</span></div>
      ))}
      {r.change > 0 && <div className="r-line"><span>Troco</span><span>{formatBRL(r.change)}</span></div>}
    </div>
  );
}

