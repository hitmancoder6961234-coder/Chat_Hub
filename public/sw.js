// Chat-Dock service worker: offline app shell + on-device cache for big 4K-8K wallpapers.
const VERSION = 'nn-v15';
const SHELL = `${VERSION}-shell`;
const WALLS = 'nn-wallpapers';
const MAX_WALLS = 40;
const SHELL_FILES = [
  '/', '/index.html', '/css/app.css', '/icons/cd-logo-256.png', '/icons/cd-favicon-64.png', '/icons/cd-192.png',
  '/js/app.js', '/js/api.js', '/js/ui.js', '/js/store.js', '/js/auth.js', '/js/posts.js', '/js/chat.js',
  '/js/reactions.js', '/js/search.js', '/js/settings.js', '/js/wallpaper.js', '/js/secret.js', '/js/stats.js', '/js/palette.js', '/js/bots.js', '/js/drive.js', '/js/fit.js', '/js/requests.js', '/js/cropper.js',
];
const WALL_HOSTS = /(^|\.)wallhaven\.cc$|(^|\.)picsum\.photos$|^i\.pinimg\.com$/;

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache, so a new version never stores old copies of its files.
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== WALLS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_WALLS; i += 1) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Wallpapers: cache-first, so a 20 MB 8K image downloads only once.
  if (WALL_HOSTS.test(url.hostname) && req.destination === 'image') {
    e.respondWith(caches.open(WALLS).then(async (c) => {
      const hit = await c.match(req, { ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') { c.put(req, res.clone()).then(() => trim(c)).catch(() => {}); }
      return res;
    }));
    return;
  }

  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/files/')) return;

  // Pages: network first, offline falls back to the cached shell.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html')));
    return;
  }

  // App name / icons: always ask the network first (so installed apps see new branding), cache only as offline fallback.
  if (url.pathname === '/manifest.webmanifest' || url.pathname === '/favicon.ico' || url.pathname.startsWith('/icons/')) {
    e.respondWith(fetch(req, { cache: 'no-cache' }).catch(() => caches.match(req)));
    return;
  }
  // Static files: serve from cache, refresh in the background (revalidated with the server, not the HTTP cache).
  e.respondWith(caches.open(SHELL).then(async (c) => {
    const hit = await c.match(req);
    const net = fetch(req, { cache: 'no-cache' }).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
