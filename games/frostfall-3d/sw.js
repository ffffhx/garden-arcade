const CACHE_NAME = 'frostfall-3d-v15.0.0';
const CACHE_VERSION = CACHE_NAME;
const ASSET_CACHE = `${CACHE_VERSION}-assets`;
const SHELL_CACHE = `${CACHE_VERSION}-shell`;

const SHELL_PRECACHE = ['./', './index.html', './manifest.webmanifest'];
const ICON_PRECACHE = ['./icon-192.svg', './icon-512.svg'];

async function safeCacheAdd(cacheName, urls) {
  try {
    const cache = await caches.open(cacheName);
    await Promise.all(
      urls.map(async (url) => {
        try {
          const req = new Request(url, { cache: 'no-store' });
          const res = await fetch(req);
          if (res && res.ok) {
            await cache.put(url, res.clone());
          }
        } catch {
          // Ignore individual fetch/cache errors so SW install never fails
        }
      })
    );
  } catch {
    // Ignore cache open errors
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    Promise.all([
      safeCacheAdd(SHELL_CACHE, SHELL_PRECACHE),
      safeCacheAdd(ASSET_CACHE, ICON_PRECACHE),
    ]).catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => !key.startsWith(CACHE_VERSION))
            .map((key) => caches.delete(key).catch(() => false))
        );
      } catch {
        // Ignore cleanup errors
      }
      try {
        await self.clients.claim();
      } catch {
        // Ignore claim errors
      }
    })()
  );
});

async function networkFirst(request, cacheName, fallbackKeys = []) {
  try {
    const freshReq = new Request(request.url, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'follow',
    });
    const res = await fetch(freshReq);
    if (res && res.ok && cacheName) {
      try {
        const cache = await caches.open(cacheName);
        await cache.put(request.url, res.clone());
      } catch {
        // Ignore quota / cache write failures
      }
    }
    return res;
  } catch {
    try {
      if (cacheName) {
        const cache = await caches.open(cacheName);
        const direct = await cache.match(request);
        if (direct) return direct;
        for (const key of fallbackKeys) {
          const hit = await cache.match(key);
          if (hit) return hit;
        }
      }
      const anyHit = await caches.match(request);
      if (anyHit) return anyHit;
      for (const key of fallbackKeys) {
        const hit = await caches.match(key);
        if (hit) return hit;
      }
    } catch {
      // Ignore cache read failures
    }
    return new Response('Offline', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function cacheFirst(request, cacheName) {
  try {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;

    const res = await fetch(request);
    if (res && res.ok) {
      try {
        await cache.put(request, res.clone());
      } catch {
        // Ignore quota / cache write failures
      }
    }
    return res;
  } catch {
    try {
      const fallback = await caches.match(request);
      if (fallback) return fallback;
    } catch {
      // Ignore cache read failures
    }
    return new Response('Offline', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const pathname = url.pathname;

  // 1. HTML navigations / root / index.html -> STRICT NETWORK-FIRST
  if (
    request.mode === 'navigate' ||
    request.destination === 'document' ||
    pathname === '/' ||
    pathname.endsWith('/') ||
    pathname.endsWith('/index.html')
  ) {
    event.respondWith(networkFirst(request, SHELL_CACHE, ['./index.html', './']));
    return;
  }

  // 2. Service worker script & web manifest -> STRICT NETWORK-FIRST
  if (pathname.endsWith('/sw.js')) {
    event.respondWith(networkFirst(request, null, []));
    return;
  }
  if (pathname.endsWith('/manifest.webmanifest')) {
    event.respondWith(networkFirst(request, SHELL_CACHE, ['./manifest.webmanifest']));
    return;
  }

  // 3. Hashed Vite build assets (/assets/*) & static SVG icons -> CACHE-FIRST
  if (pathname.includes('/assets/') || pathname.endsWith('.svg')) {
    event.respondWith(cacheFirst(request, ASSET_CACHE));
    return;
  }

  // 4. Any other same-origin GET -> Network-First fallback
  event.respondWith(networkFirst(request, SHELL_CACHE, []));
});
