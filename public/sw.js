/* eslint-disable no-restricted-globals */
const SHELL_CACHE = 'proofly-shell-v4';
const RUNTIME_STATIC_CACHE = 'proofly-static-v4';
const ALL_CACHES = [SHELL_CACHE, RUNTIME_STATIC_CACHE];

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

const BLOCKED_EXTERNAL_HOSTS = [
  'googleapis.com',
  'firebasestorage.app',
  'firebaseio.com',
  'firebaseapp.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firestore.googleapis.com',
  'storage.googleapis.com',
];

function isCacheableStaticRequest(request) {
  if (!request || request.method !== 'GET') return false;
  if (request.headers && request.headers.has('Authorization')) return false;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }

  if (url.origin !== self.location.origin) {
    return false;
  }

  for (const host of BLOCKED_EXTERNAL_HOSTS) {
    if (url.hostname === host || url.hostname.endsWith(`.${host}`)) {
      return false;
    }
  }

  const pathname = url.pathname;
  if (
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname.startsWith('/.netlify/') ||
    pathname.startsWith('/__/auth/') ||
    pathname.startsWith('/__vite') ||
    pathname.startsWith('/src/') ||
    pathname.startsWith('/node_modules/') ||
    pathname.startsWith('/@vite/') ||
    pathname.startsWith('/@react-refresh') ||
    pathname.startsWith('/@id/') ||
    pathname.startsWith('/@fs/') ||
    url.searchParams.has('v') ||
    url.searchParams.has('t') ||
    url.searchParams.has('import')
  ) {
    return false;
  }

  if (request.mode === 'navigate') {
    return true;
  }

  if (
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/icon.svg' ||
    pathname === '/firebase-applet-config.json' ||
    pathname.startsWith('/assets/')
  ) {
    return true;
  }

  return /\.(?:js|mjs|css|png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/i.test(pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            const response = await fetch(new Request(url, { cache: 'reload' }));
            if (response && response.ok && response.type === 'basic') {
              await cache.put(url, response.clone());
            }
          } catch {
            // Skip individual optional precache failure cleanly
          }
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => {
          if (!ALL_CACHES.includes(key)) {
            return caches.delete(key);
          }
          return Promise.resolve(false);
        })
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!isCacheableStaticRequest(request)) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
            const cache = await caches.open(SHELL_CACHE);
            cache.put('/index.html', networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          const cachedIndex =
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            (await caches.match(request));
          if (cachedIndex) {
            return cachedIndex;
          }
          return new Response(
            '<!doctype html><html><head><meta charset="utf-8"><title>PROOFLY Offline</title></head><body style="font-family:sans-serif;background:#F6F4EF;color:#111820;padding:32px;"><h1>PROOFLY is offline</h1><p>Reconnect briefly and open PROOFLY once to finish caching the application shell.</p></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        }
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(RUNTIME_STATIC_CACHE);
      const cached = (await cache.match(request)) || (await caches.match(request));

      const fetchAndUpdate = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(fetchAndUpdate);
        return cached;
      }

      const fresh = await fetchAndUpdate;
      if (fresh) return fresh;
      return new Response('Offline static resource unavailable.', { status: 504 });
    })()
  );
});
