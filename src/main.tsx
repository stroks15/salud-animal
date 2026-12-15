import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

// Rutas públicas sin login: se cargan aparte para no montar el panel interno
// ni cargar datos de la clínica en el navegador del cliente.
const PublicBookingPage = lazy(() =>
  import('./components/Public/PublicBookingPage').then((m) => ({ default: m.PublicBookingPage }))
);
const PublicAppointmentManagePage = lazy(() =>
  import('./components/Public/PublicAppointmentManagePage').then((m) => ({
    default: m.PublicAppointmentManagePage,
  }))
);
const App = lazy(() => import('./App').then((m) => ({ default: m.App })));

function Root() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/agendar') {
    return (
      <Suspense fallback={<p style={{ padding: 24 }}>Cargando agenda…</p>}>
        <PublicBookingPage />
      </Suspense>
    );
  }
  if (path.startsWith('/cita/')) {
    return (
      <Suspense fallback={<p style={{ padding: 24 }}>Cargando tu cita…</p>}>
        <PublicAppointmentManagePage />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={<p style={{ padding: 24 }}>Cargando Salud Animal…</p>}>
      <App />
    </Suspense>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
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
