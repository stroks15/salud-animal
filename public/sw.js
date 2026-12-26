/* Service worker de Salud Animal (Clínica Veterinaria).
 * Mínimo y seguro: solo cachea recursos estáticos del mismo origen.
 * Nunca intercepta ni cachea peticiones a Supabase, Google Fonts ni a
 * ninguna API externa. No debe romper la carga actual: ante cualquier
 * fallo, la petición sigue su curso normal por la red.
 */

const STATIC_CACHE = 'salud-animal-static-v2';
const PAGES_CACHE = 'salud-animal-pages-v2';
const CURRENT_CACHES = [STATIC_CACHE, PAGES_CACHE];

// Recursos estáticos propios: JS/CSS/imágenes/fuentes del mismo origen.
// Los archivos de Vite llevan hash en el nombre, así que la versión del
// caché solo se toca cuando cambia la lógica de este service worker.
function isStaticAsset(url) {
  return (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') ||
      url.pathname.startsWith('/icons/') ||
      url.pathname === '/logo.svg' ||
      url.pathname === '/manifest.webmanifest' ||
      /\.(?:js|css|png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/i.test(url.pathname))
  );
}

self.addEventListener('install', (event) => {
  // Activar la nueva versión en cuanto se instala, sin esperar a que se
  // cierren las pestañas abiertas.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Eliminar cachés de versiones anteriores.
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => !CURRENT_CACHES.includes(name)).map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Solo peticiones GET del mismo origen. Todo lo demás (Supabase, Google
  // Fonts, APIs externas, POST/PUT/DELETE) pasa directo a la red sin tocarse.
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navegación (carga de la app): network-first. Si no hay red, se sirve
  // la última versión cacheada de la página, si existe.
  if (request.mode === 'navigate') {
    if (['/agendar','/inicio','/mi-mascota'].includes(url.pathname) || url.pathname.startsWith('/cita/')) return;
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          const copy = response.clone();
          const cache = await caches.open(PAGES_CACHE);
          await cache.put(request, copy);
          return response;
        } catch (error) {
          const cached = await caches.match(request);
          if (cached) return cached;
          throw error;
        }
      })(),
    );
    return;
  }

  // Recursos estáticos del mismo origen: cache-first. Si no está en caché,
  // se descarga de la red y se guarda una copia para la próxima vez.
  if (isStaticAsset(url)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok) {
          const copy = response.clone();
          const cache = await caches.open(STATIC_CACHE);
          await cache.put(request, copy);
        }
        return response;
      })(),
    );
  }
});
