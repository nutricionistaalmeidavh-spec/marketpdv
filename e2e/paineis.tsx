// Página só de desenvolvimento para capturar os painéis de P3/P4 com API simulada (e2e/p3p4.mjs).
import { createRoot } from 'react-dom/client';
import '../src/styles.css';
import { DispositivosPanel } from '../src/features/rede/index.ts';
import { Assistente, Comissoes, PixCobranca, SugestaoCompra } from '../src/features/diferenciais/index.ts';

const which = new URLSearchParams(location.search).get('p');
const panels: Record<string, JSX.Element> = {
  dispositivos: <DispositivosPanel />,
  sugestao: <SugestaoCompra onCriarPedido={() => {}} />,
  comissoes: <Comissoes />,
  assistente: <Assistente />,
  pix: <div style={{ maxWidth: 320 }}><PixCobranca saleId="154" amountCents={5496} onPaid={() => {}} onManualConfirm={() => {}} /></div>,
};
createRoot(document.getElementById('root')!).render(<div style={{ padding: 24, maxWidth: 980 }}>{panels[which ?? 'dispositivos']}</div>);
