const CACHE = 'mi-equipo-cache-v9';
const FILES = [
  './', './index.html', './style.css', './team-library.js', './app.js',
  './manifest.webmanifest', './futbol.png', './escudo-club.png',
  './cloud-config.js', './team-cloud.js'
];
const assets = new Set(FILES.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys
      .filter(key => key.startsWith('mi-equipo-cache-') && key !== CACHE)
      .map(key => caches.delete(key)))),
    self.clients.claim()
  ]));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  url.search = '';
  if (request.method !== 'GET' || !assets.has(url.href)) return;
  event.respondWith((async () => {
    try {
      return await fetch(request);
    } catch {
      const cache = await caches.open(CACHE);
      return await cache.match(url.href) || Response.error();
    }
  })());
});
