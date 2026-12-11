const CACHE = 'blue-water-shell-v3';
const SHELL = ['/', '/login', '/setup', '/offline', '/manifest.webmanifest'];

async function cacheOfflinePage(cache) {
  const response = await fetch('/offline', { cache: 'reload', credentials: 'same-origin' });
  if (!response.ok) throw new Error('Offline workspace could not be cached.');
  await cache.put('/offline', response.clone());
  const html = await response.text();
  const assets = new Set();
  for (const match of html.matchAll(/(?:src|href)="([^"]*\/_next\/static\/[^\"]+)"/g)) {
    try {
      const asset = new URL(match[1], self.location.origin);
      if (asset.origin === self.location.origin && asset.pathname.startsWith('/_next/static/')) assets.add(asset.href);
    } catch { /* Ignore malformed asset URLs in the public shell. */ }
  }
  await Promise.all([...assets].map(async asset => {
    try {
      const file = await fetch(asset, { credentials: 'same-origin' });
      if (file.ok) await cache.put(asset, file);
    } catch { /* The page shell can still use assets already in the runtime cache. */ }
  }));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await cacheOfflinePage(cache);
  })());
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('blue-water-') && key !== CACHE).map(key => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (response.ok) void caches.open(CACHE).then(cache => cache.put(request, response.clone()));
      return response;
    })));
    return;
  }

  if (request.mode === 'navigate') {
    const safeShellRoute = ['/', '/login', '/setup', '/offline'].includes(url.pathname);
    event.respondWith(fetch(request).then(response => {
      if (safeShellRoute && response.ok) void caches.open(CACHE).then(cache => cache.put(url.pathname, response.clone()));
      return response;
    }).catch(async () => {
      const cache = await caches.open(CACHE);
      const cachedShell = safeShellRoute ? await cache.match(url.pathname) : undefined;
      if (cachedShell) return cachedShell;
      if (url.pathname !== '/offline') {
        const localWorkspace = new URL('/offline', self.location.origin);
        if (url.pathname.startsWith('/dashboard')) localWorkspace.searchParams.set('from', url.pathname);
        return Response.redirect(localWorkspace, 302);
      }
      return (await cache.match('/offline')) || Response.error();
    }));
  }
});
