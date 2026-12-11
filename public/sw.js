/* TM Spotlight Studio Service Worker
 * - Caches static application shell assets and read-only template packages under APP_SHELL_CACHE_PREFIX.
 * - Supports offline SPA navigation for both Studio (/) and Digital Signage routes (/546, /582, /820).
 * - Explicitly preserves signage offline publication caches (tm-signage-pub-*, tm-signage-meta-*) across app upgrades.
 * - Never caches blob:, data:, POST/PUT requests, or unfinished recognition form inputs.
 */
const APP_SHELL_CACHE_PREFIX = 'tm-app-shell-';
const LEGACY_APP_CACHE_PREFIXES = ['tm-spotlight-studio-', 'tm-recognition-studio-'];
const CACHE_NAME = `${APP_SHELL_CACHE_PREFIX}v0.4.0`;

const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-64.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-bjs.png',
  '/templates/index.json',
  '/templates/bjs-spotlight-cards/manifest.json',
  '/templates/bjs-spotlight-cards/fonts/inter-latin-400-normal.woff2',
  '/templates/bjs-spotlight-cards/fonts/inter-latin-400-italic.woff2',
  '/templates/bjs-spotlight-cards/fonts/inter-latin-600-normal.woff2',
  '/templates/bjs-spotlight-cards/fonts/inter-latin-700-normal.woff2',
  '/templates/bjs-spotlight/manifest.json',
  '/templates/bjs-spotlight/nominees-background-modified.jpg',
  '/templates/bjs-spotlight/winner-background-modified.jpg',
  '/templates/bjs-spotlight/fonts/inter-latin-400-normal.woff2',
  '/templates/bjs-spotlight/fonts/inter-latin-400-italic.woff2',
  '/templates/bjs-spotlight/fonts/inter-latin-600-normal.woff2',
  '/templates/bjs-spotlight/fonts/inter-latin-700-normal.woff2',
  /* __PRECACHE_ASSETS__ */
];

function isSpaRoutePathname(pathname) {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean === '/' || clean === '/index.html' || /^\/\d{3,4}$/.test(clean);
}

function isApprovedAppShellPath(pathname) {
  return (
    isSpaRoutePathname(pathname) ||
    pathname === '/manifest.webmanifest' ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/icons/') ||
    pathname.startsWith('/templates/')
  );
}

function isStaleAppShellCacheKey(key) {
  if (key === CACHE_NAME) {
    return false;
  }
  // Never touch tm-signage-pub-* or tm-signage-meta-* offline publication caches!
  if (key.startsWith('tm-signage-')) {
    return false;
  }
  return (
    key.startsWith(APP_SHELL_CACHE_PREFIX) ||
    LEGACY_APP_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => isStaleAppShellCacheKey(key))
            .map((staleKey) => caches.delete(staleKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never intercept local dev storage mirror or API endpoints in service worker
  if (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/storage/')) {
    return;
  }

  if (!isApprovedAppShellPath(url.pathname)) {
    return;
  }

  const isNavigationOrSpaRoute =
    request.mode === 'navigate' || isSpaRoutePathname(url.pathname);

  if (isNavigationOrSpaRoute) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone));
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match('/index.html').then(
            (cachedShell) =>
              cachedShell || new Response('Offline application shell unavailable', { status: 503 }),
          ),
        ),
    );
    return;
  }

  // Network-first for JSON manifests/registries
  if (url.pathname.endsWith('.json')) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match(request).then(
            (cached) => cached || new Response('Offline resource unavailable', { status: 503 }),
          ),
        ),
    );
    return;
  }

  // Cache-first for immutable hashed bundles, icons, template backgrounds, and local fonts
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(request).then((networkResponse) => {
        if (networkResponse && networkResponse.ok) {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return networkResponse;
      });
    }),
  );
});
