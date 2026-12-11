import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AuthGate } from './auth/AuthGate.tsx';
import './styles.css';

// A Gestão (P2) carrega sob demanda para não pesar na abertura do caixa.
const GestaoApp = lazy(() => import('./features/gestao/GestaoApp.tsx'));

function Root() {
  const [gestao, setGestao] = useState(() => location.hash.startsWith('#/gestao'));
  useEffect(() => {
    const on = () => setGestao(location.hash.startsWith('#/gestao'));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return gestao ? (
    <Suspense fallback={null}>
      <GestaoApp />
    </Suspense>
  ) : (
    <App />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthGate>
      <Root />
    </AuthGate>
  </StrictMode>,
);
