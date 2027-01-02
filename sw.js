// Service worker: keeps the app itself available offline.
// When you change any app file, bump VERSION so devices pick up the new files.
const VERSION = 'v31';
const APP_CACHE = `weekboard-app-${VERSION}`;
const FONT_CACHE = 'weekboard-fonts';

const ASSETS = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/config.js',
  'js/supabase-client.js',
  'js/db.js',
  'js/dates.js',
  'js/store.js',
  'js/sync.js',
  'js/rules.js',
  'js/reports.js',
  'js/meteo.js',
  'js/plants.js',
  'js/training.js',
  'js/training-rules.js',
  'js/training-ui.js',
  'js/training-charts.js',
  'js/coach.js',
  'js/coach-ui.js',
  'js/groceries.js',
  'vendor/supabase.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => cache.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('weekboard-app-') && k !== APP_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The app's own files: from the cache, falling back to the network.
  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate') {
      const index = new URL('index.html', self.registration.scope).href;
      event.respondWith(caches.match(index).then((r) => r || fetch(req)));
    } else {
      event.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
    }
    return;
  }

  // Web fonts: cache on first use so they work offline too.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
        return res;
      }).catch(() => new Response('', { status: 504 })),
    );
  }
  // Everything else (Supabase API) goes straight to the network.
});
