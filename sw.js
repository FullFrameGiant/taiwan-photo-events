/* 先連網、失敗才用快取：山上沒訊號時仍能打開看過的內容 */
const C = 'tpe-v4', SHELL = ['./', 'index.html', 'assets/style.css', 'assets/theme.js', 'assets/app.js', 'assets/update.js', 'assets/map.js', 'assets/leaflet/leaflet.js', 'assets/leaflet/leaflet.css', 'data/events.json', 'data/auto.json', 'data/clubs.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(u.origin + u.pathname, k)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
