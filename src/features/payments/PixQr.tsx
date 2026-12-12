import { useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { Copy, Check } from 'lucide-react';
import { buildPixPayload, type PixConfig } from './pix.ts';

/** QR Code Pix estático com valor e "copia e cola". A confirmação é manual. */
export function PixQr({ config, amount }: { config: PixConfig; amount: number }) {
  const [copied, setCopied] = useState(false);
  const result = useMemo(() => {
    try {
      const payload = buildPixPayload(config, amount);
      const qr = qrcode(0, 'M');
      qr.addData(payload);
      qr.make();
      return { payload, svg: qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [config, amount]);
  if ('error' in result) return <p className="field-error" role="alert">{result.error}</p>;
  return (
    <div className="pix-box">
      <div className="pix-qr" role="img" aria-label="QR Code Pix" dangerouslySetInnerHTML={{ __html: result.svg }} />
      <div className="pix-copy">
        <small>Pix copia e cola</small>
        <code data-testid="pix-payload">{result.payload}</code>
        <button
          type="button"
          className="btn small"
          onClick={() => {
            void navigator.clipboard?.writeText(result.payload).then(() => setCopied(true));
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? 'Copiado' : 'Copiar código'}
        </button>
        <small className="muted">Confira o recebimento no app do banco antes de confirmar.</small>
      </div>
    </div>
  );
}
