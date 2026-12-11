const CACHE = 'blue-water-shell-v7';
const SHELL = ['/', '/login', '/setup', '/manifest.webmanifest'];
let offlineRefresh;

async function cacheOfflinePage(cache) {
  const response = await fetch('/offline', { cache: 'no-store', credentials: 'same-origin' });
  if (!response.ok) throw new Error('Offline workspace could not be cached.');
  const html = await response.clone().text();
  const assets = new Set();
  for (const match of html.matchAll(/(?:src|href)="([^"]*\/_next\/static\/[^\"]+)"/g)) {
    try {
      const asset = new URL(match[1], self.location.origin);
      if (asset.origin === self.location.origin && asset.pathname.startsWith('/_next/static/')) assets.add(asset.href);
    } catch { /* Ignore malformed asset URLs in the public shell. */ }
  }
  if (!assets.size) throw new Error('Offline workspace assets were not found.');
  await Promise.all([...assets].map(async asset => {
    if (await cache.match(asset)) return;
    const file = await fetch(asset, { credentials: 'same-origin' });
    if (!file.ok) throw new Error('An offline workspace asset could not be cached.');
    await cache.put(asset, file);
  }));
  // Keep the previous usable document until the new build's CSS and scripts are cached.
  await cache.put('/offline', response);
}

function refreshOfflinePage() {
  offlineRefresh ??= caches.open(CACHE).then(cacheOfflinePage).finally(() => { offlineRefresh = undefined; });
  return offlineRefresh;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await refreshOfflinePage();
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => /^blue-water-shell-v\d+$/.test(key) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'REFRESH_OFFLINE_SHELL') {
    event.waitUntil(refreshOfflinePage().catch(() => undefined));
  }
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
    // Never replace the offline document without warming its matching build assets.
    if (url.pathname === '/offline') event.waitUntil(refreshOfflinePage().catch(() => undefined));
    const safeShellRoute = ['/', '/login', '/setup', '/offline'].includes(url.pathname);
    event.respondWith(fetch(request).then(response => {
      if (safeShellRoute && url.pathname !== '/offline' && response.ok && !response.redirected) void caches.open(CACHE).then(cache => cache.put(url.pathname, response.clone()));
      return response;
    }).catch(async () => {
      const cache = await caches.open(CACHE);
      const offline = await cache.match('/offline');
      if (url.pathname === '/offline') return offline || Response.error();
      if (offline && url.pathname !== '/setup') {
        const localWorkspace = new URL('/offline', self.location.origin);
        if (url.pathname.startsWith('/dashboard')) localWorkspace.searchParams.set('from', url.pathname);
        return Response.redirect(localWorkspace, 302);
      }
      // Setup itself must be online; retain the public shell only as a fallback.
      return (safeShellRoute ? await cache.match(url.pathname) : undefined) || Response.error();
    }));
  }
});
