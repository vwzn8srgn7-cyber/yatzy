const CACHE = 'yatzy-v103';
const FILES = ['./', 'index.html', 'style.css?v=103', 'scoring.js?v=103', 'sfx.js?v=103', 'config.js?v=103', 'net.js?v=103', 'net-local.js?v=103', 'dice3d.js?v=103', 'vendor/three.module.min.js?v=103', 'vendor/RoundedBoxGeometry.js', 'fonts/nunito-latin.woff2', 'avatars/vreni.webp', 'avatars/peter.webp', 'avatars/marco.webp', 'app.js?v=103', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Netzwerk zuerst (damit Updates ankommen), Cache als Offline-Fallback
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).pathname.includes('/relay/')) return;   // Leitung des lokalen Test-Netzes nie zwischenspeichern
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
