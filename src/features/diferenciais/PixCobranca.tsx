import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Copy, QrCode } from 'lucide-react';
import { api } from '../../api/client.ts';
import './paineis.css';

interface Charge {
  mode: 'dinamico' | 'estatico';
  saleId: string;
  amountCents: number;
  payload: string;
  status: 'iniciando' | 'pendente' | 'pago' | 'expirado' | 'cancelado';
  reason?: string;
}
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * QR Pix da venda. Com PSP configurado é dinâmico e confirma sozinho (consulta a cada 3 s);
 * sem PSP, ou com o PSP fora do ar, cai no estático e o operador confirma pelo app do banco.
 */
export function PixCobranca({ saleId, amountCents, onPaid, onManualConfirm }: { saleId: string; amountCents: number; onPaid: () => void; onManualConfirm: () => void }) {
  const [c, setC] = useState<Charge | null>(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api.post<Charge>('/api/pix/cobranca', { saleId, amountCents }).then(async (r) => {
      setC(r);
      if(r.payload)setQr(await QRCode.toDataURL(r.payload, { margin: 1, width: 260 }));
      if(r.status==='pago')onPaid();
    }).catch((e: Error) => setError(e.message));
  }, [saleId, amountCents]);

  useEffect(() => {
    if (!c || c.mode !== 'dinamico' || !['pendente','expirado','iniciando'].includes(c.status)) return;
    const t = setInterval(() => {
      api.get<Charge>(`/api/pix/cobranca?venda=${encodeURIComponent(saleId)}`).then((r) => {
        setC(r);
        if (r.status === 'pago') onPaid();
      }).catch(() => {});
    }, 3000);
    return () => clearInterval(t);
  }, [c, saleId, onPaid]);

  if(error)return <div><p className="pn-error">{error}</p><button className="pn-btn" onClick={()=>{setError(null);api.post<Charge>('/api/pix/cobranca',{saleId,amountCents}).then(async r=>{setC(r);if(r.payload)setQr(await QRCode.toDataURL(r.payload,{margin:1,width:260}));if(r.status==='pago')onPaid()}).catch(e=>setError(e.message))}}>Consultar / repetir mesma cobrança</button></div>;
  if (!c) return <p className="muted">Gerando QR…</p>;
  return (
    <div className="pn-pix">
      {c.status === 'pago' ? (
        <p className="pn-ok"><CheckCircle2 size={20} /> Pix de {brl(c.amountCents)} recebido</p>
      ) : (
        <>
          {qr && <img src={qr} alt={'QR Pix de ' + brl(c.amountCents)} width={220} height={220} />}
          <p className="pn-total">{brl(c.amountCents)}</p>
          <button className="pn-btn ghost small" onClick={() => navigator.clipboard?.writeText(c.payload).then(() => setCopied(true))}><Copy size={14} /> {copied ? 'Copiado' : 'Copia e cola'}</button>
          {c.mode === 'dinamico' ? (
            <p className="muted"><QrCode size={14} /> Aguardando pagamento… a confirmação chega sozinha.</p>
          ) : (
            <>
              {c.reason && <p className="pn-warn">{c.reason}</p>}
              <button className="pn-btn" onClick={onManualConfirm}>Conferi no banco: confirmar recebimento</button>
            </>
          )}
          {c.status === 'expirado' && <p className="pn-warn">QR expirou. Feche e gere outro.</p>}
        </>
      )}
    </div>
  );
}
