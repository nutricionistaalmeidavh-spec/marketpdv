import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MovelApp } from './MovelApp.tsx';
import '../../../styles.css';
import './movel.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MovelApp />
  </StrictMode>,
);
