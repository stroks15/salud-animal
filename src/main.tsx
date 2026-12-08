import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Instalación desde el navegador (PWA): registra el service worker solo en
// producción. Si el registro falla, la app sigue funcionando sin caché
// offline; el error se ignora de forma silenciosa.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Sin service worker: la app funciona igual, solo sin instalación offline.
    });
  });
}
