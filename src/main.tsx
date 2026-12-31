import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Не найден элемент #root');

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
