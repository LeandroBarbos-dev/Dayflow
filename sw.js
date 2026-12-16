const CACHE_NAME = 'dayflow-shell-v23';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/app.js',
  './js/ui.js',
  './js/forms.js',
  './js/charts.js',
  './js/alarms.js',
  './js/gamification.js',
  './js/share-card.js',
  './js/tutorial.js',
  './js/store.js',
  './js/utils.js',
  './js/ai-service.js',
  './js/firebase-service.js',
  './js/firebase-config.js',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Deixa chamadas externas (Firebase, Google Auth, Gemini API, fontes) irem direto pela rede
  if (url.origin !== self.location.origin) {
    return;
  }

  // Network-first para garantir atualizações imediatas online, com fallback instantâneo no cache offline
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});
