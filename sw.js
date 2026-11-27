// Cache-first Service Worker for app shell; network-only for Gemini API calls.

const CACHE_NAME = 'hoerlabor-pocket-v4';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './icons/icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/fflate.esm.js',
  './schemas/export.schema.json',
  './schemas/songcards.schema.json',
  './data/reset_rule.json',
  './data/vowels.json',
  './data/default_cards.json',
  './data/routines/kompakt-15.json',
  './data/routines/voll-30.json',
  './data/routines/reset-2.json',
  './data/routines/cooldown-5.json',
  './data/decks/roulette.json',
  './data/decks/regisseur.json',
  './data/decks/joker.json',
  './data/decks/bingo.json',
  './data/decks/pausen.json',
  './core/main.js',
  './core/constants.js',
  './core/storage.js',
  './core/state.js',
  './core/registry.js',
  './core/export.js',
  './core/ai.js',
  './core/ui.js',
  './core/audio/dsp.js',
  './core/audio/stretch.js',
  './core/audio/worklet.js',
  './core/audio/engine.js',
  './core/audio/drone.js',
  './modules/timer/index.js',
  './modules/ampel/index.js',
  './modules/log/index.js',
  './modules/live/index.js',
  './modules/falsett/index.js',
  './modules/vokalmap/index.js',
  './modules/karten/index.js',
  './modules/check/index.js',
  './modules/schnellcheck/index.js',
  './modules/looper/index.js',
  './modules/looper/scoring.js',
  './modules/songkarten/index.js',
  './modules/songkarten/logic.js',
  './modules/duo/index.js',
  './modules/duo/logic.js',
  './modules/duo/decks.js',
  './modules/duo/session.js',
  './modules/diagnose/index.js',
  './modules/diagnose/logic.js',
  './modules/settings/index.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Never cache external API calls (Gemini API) or non-GET requests
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
        }
        return res;
      }).catch(() => {
        if (event.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('Offline', { status: 503 });
      });
    })
  );
});
