/* Every Dock service worker: keeps the app, your route, dock data and map tiles usable without signal. */
const V = 'ed-v2';
const SHELL = `${V}-shell`, DATA = `${V}-data`, TILES = `${V}-tiles`;
const TILE_MAX = 2500;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/data/hoods.json', '/data/visited.json', '/data/stats.json', '/data/docks-fallback.json', '/data/trains.json', '/data/basemap.json', '/icon.svg', '/maplibre-gl-worker.mjs']).catch(() => {})));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (!k.startsWith(V)) await caches.delete(k);
    await self.clients.claim();
  })());
});

const networkFirst = async (req, cacheName, mark) => {
  const c = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await c.match(req, { ignoreSearch: req.mode === 'navigate' }) || (req.mode === 'navigate' ? await caches.match('/') : null);
    if (!hit) throw err;
    if (!mark) return hit;
    const h = new Headers(hit.headers); h.set('x-offline', '1');
    return new Response(await hit.blob(), { status: hit.status, headers: h });
  }
};

const cacheFirst = async (req, cacheName) => {
  const c = await caches.open(cacheName);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') c.put(req, res.clone());
  return res;
};

const staleWhileRevalidate = async (req, cacheName, trim) => {
  const c = await caches.open(cacheName);
  const hit = await c.match(req);
  const net = fetch(req).then(async (res) => {
    if (res.ok) { await c.put(req, res.clone()); if (trim) trimCache(c); }
    return res;
  }).catch(() => null);
  return hit || (await net) || Response.error();
};

let trimming = false;
async function trimCache(c) {
  if (trimming) return; trimming = true;
  try { const keys = await c.keys(); for (let i = 0; i < keys.length - TILE_MAX; i++) await c.delete(keys[i]); } finally { trimming = false; }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === self.location.origin) {
    if (u.pathname.startsWith('/_next/static/') || u.pathname === '/maplibre-gl-worker.mjs') return e.respondWith(cacheFirst(req, SHELL));
    if (u.pathname.startsWith('/api/stations')) return e.respondWith(networkFirst(req, DATA, true));
    if (u.pathname.startsWith('/api/subway')) return e.respondWith(staleWhileRevalidate(req, DATA));
    if (u.pathname.startsWith('/data/')) return e.respondWith(staleWhileRevalidate(req, SHELL));
    if (req.mode === 'navigate') return e.respondWith(networkFirst(req, SHELL));
    return;
  }
  if (u.hostname === 'tiles.openfreemap.org') return e.respondWith(staleWhileRevalidate(req, TILES, true));
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') return e.respondWith(cacheFirst(req, SHELL));
});
