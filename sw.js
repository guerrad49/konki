const CACHE_NAME = 'konki-v2';

const PRECACHE_ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'assets/icon-180.png',
  'assets/icon-512.png',
  'src/styles.css',
  'src/constants.js',
  'src/state.js',
  'src/episodes.js',
  'src/api.js',
  'src/render.js',
  'src/app.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }
  if (new URL(request.url).origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(request, { ignoreSearch: true }).then((cached) => {
          if (cached) {
            return cached;
          }
          if (request.mode === 'navigate') {
            return caches.match('index.html');
          }
          return undefined;
        })
      )
  );
});
