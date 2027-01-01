// RentFlow Service Worker for Offline PWA Support
const CACHE_NAME = 'rentflow-v4';
// Las partes de la app (/assets/...) tienen nombre único por versión: se guardan aparte para abrir sin señal.
const ASSETS_CACHE = 'rentflow-assets';
const ASSETS_TO_CACHE = [
  '/',
  '/index.html',
  '/manifest.webmanifest?v=2',
  '/favicon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME && key !== ASSETS_CACHE).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Never intercept Vite dev server / localhost requests
  if (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1') {
    return;
  }

  const url = new URL(event.request.url);
  // Solo pedidos GET a este mismo sitio (no Supabase, Google, ni /api).
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  // Navigation: red primero, sin señal la copia guardada
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(() => caches.match('/index.html').then((r) => r || Response.error()))
    );
    return;
  }

  // Partes de la app: si ya están guardadas se usan; si no, se bajan y se guardan.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(ASSETS_CACHE).then((cache) =>
        cache.match(event.request).then(
          (guardada) =>
            guardada ||
            fetch(event.request).then((response) => {
              if (response.ok) cache.put(event.request, response.clone());
              return response;
            })
        )
      )
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => cachedResponse || fetch(event.request))
  );
});

// Limpieza: quita partes de versiones viejas cuando la caché crece demasiado.
self.addEventListener('message', (event) => {
  if (event.data !== 'limpiar-assets') return;
  caches.open(ASSETS_CACHE).then((cache) =>
    cache.keys().then((reqs) => {
      if (reqs.length <= 120) return;
      return Promise.all(reqs.slice(0, reqs.length - 120).map((r) => cache.delete(r)));
    })
  );
});
