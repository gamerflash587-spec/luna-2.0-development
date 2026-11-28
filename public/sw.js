// LUNA 2.0 service worker. Only LUNA-owned cache names are ever removed.
// API calls and user/reference audio remain network-only; hashed app assets
// and the navigation shell are available after a successful online install.
const CACHE_PREFIX = 'luna-app-';
const SHELL_CACHE = 'luna-app-shell-v2';
const STATIC_CACHE = 'luna-app-static-v2';
const LEGACY_LUNA_CACHES = new Set(['luna-shell-v1', 'luna-static-v1']);
const SHELL_ASSETS = ['/', '/index.html'];
const STATIC_ASSETS = [
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
];

function isHashedAppAsset(pathname) {
  return /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/i.test(pathname);
}

function offlinePage() {
  return new Response(
    '<html lang="hi"><body style="background:#030712;color:#67e8f9;font-family:sans-serif;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1>LUNA 2.0</h1><p>ऑफ़लाइन हो — इंटरनेट कनेक्शन जाँचो 📡</p></div></body></html>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shellCache = await caches.open(SHELL_CACHE);
    await shellCache.addAll(SHELL_ASSETS);

    // Precache only Vite's hashed JavaScript/CSS bundles, never voice samples.
    const indexResponse = await fetch('/index.html', { cache: 'reload' });
    if (indexResponse.ok) {
      const html = await indexResponse.text();
      const assetPaths = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/gi)]
        .map((match) => match[1])
        .map((path) => new URL(path, self.location.origin))
        .filter((url) => url.origin === self.location.origin && isHashedAppAsset(url.pathname))
        .map((url) => `${url.pathname}${url.search}`);
      if (assetPaths.length) await shellCache.addAll([...new Set(assetPaths)]);
    }

    const staticCache = await caches.open(STATIC_CACHE);
    await staticCache.addAll(STATIC_ASSETS);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys
        .filter((key) => (key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE && key !== STATIC_CACHE) || LEGACY_LUNA_CACHES.has(key))
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return; // always live

  // Icons & static assets: cache-first
  if (url.pathname.startsWith('/icons/') || url.pathname === '/manifest.json') {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        try {
          const res = await fetch(req);
          if (res.ok) cache.put(req, res.clone());
          return res;
        } catch {
          return hit || new Response('', { status: 503 });
        }
      })
    );
    return;
  }

  // Hashed production JS/CSS is immutable and pre-cached during installation.
  if (isHashedAppAsset(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const response = await fetch(req);
      if (response.ok) await cache.put(req, response.clone());
      return response;
    })());
    return;
  }

  // Navigation stays current online and falls back to the cached app shell.
  if (req.mode !== 'navigate') return;
  event.respondWith(
    (async () => {
      try {
        const res = await fetch(req);
        if (res.ok) {
          const cache = await caches.open(SHELL_CACHE);
          await cache.put(req, res.clone());
        }
        return res;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        const cached = (await cache.match(req)) || (await cache.match('/index.html'));
        if (cached) return cached;
        return offlinePage();
      }
    })()
  );
});
