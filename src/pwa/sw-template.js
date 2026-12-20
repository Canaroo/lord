/*
 * Beat Frets service worker (written at build time by vite.config.ts): the game, its charts,
 * fonts and icons are cached on install, so it loads instantly and plays offline.
 *   - the page: network first (a new version shows up as soon as it's published), the cache
 *     when offline or slow
 *   - everything else of ours: the cache first (built files have hashed names, so they never
 *     go stale), then the network
 * A new build has a new cache name; the old caches (Beat Frets 1.x included) are deleted.
 */
'use strict';
const VERSION = __VERSION__;
const CACHE = 'beat-frets-' + VERSION;
const FILES = __FILES__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.startsWith('beat-frets')).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
    e.respondWith(networkFirst(req));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
    return res;
  })));
});

function networkFirst(req) {
  const net = fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./', copy)).catch(() => {}); }
    return res;
  });
  const slow = new Promise((resolve) => setTimeout(resolve, 3000));
  return Promise.race([net, slow.then(() => caches.match('./'))])
    .then((res) => res || net)
    .catch(() => caches.match('./').then((hit) => hit || Promise.reject(new Error('offline'))));
}
