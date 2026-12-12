import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}

/** Diálogo acessível: foco inicial dentro, Escape fecha, Tab fica preso no diálogo. */
export function Modal({ title, onClose, children, footer, width = 440 }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef=useRef(onClose);closeRef.current=onClose;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const previous=document.activeElement as HTMLElement|null;
    const first = el.querySelector<HTMLElement>('[data-autofocus], input:not(:disabled), button:not(.modal-close):not(:disabled)');
    (first ?? el).focus();

    function onKey(e: KeyboardEvent) {
      if(document.querySelectorAll('.modal').item(document.querySelectorAll('.modal').length-1)!==el)return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')].filter(
        (n) => !n.hasAttribute('disabled')&&n.getClientRects().length>0,
      );
      if (items.length === 0) return;
      const [a, z] = [items[0], items[items.length - 1]];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
    window.addEventListener('keydown', onKey, true);
    return () => {window.removeEventListener('keydown', onKey, true);if(previous?.isConnected)previous.focus();};
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1} style={{ width }}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn modal-close" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}
