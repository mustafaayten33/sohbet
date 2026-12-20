// Basit servis çalışanı: statik kabuk için ağ-öncelikli, çevrimdışında önbellekten.
// API (/api/) ve WebSocket istekleri atlanır.
const CACHE = 'sohbet-v1';
const DOSYALAR = ['/', '/index.html', '/style.css', '/app.js', '/manifest.webmanifest', '/ikon.svg', '/ikon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(DOSYALAR)).then(() => self.skipWaiting()).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request).then(r => { const k = r.clone(); caches.open(CACHE).then(c => c.put(e.request, k)).catch(() => {}); return r; })
      .catch(() => caches.match(e.request))
  );
});
