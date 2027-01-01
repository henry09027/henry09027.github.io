// Keeps the app and its reference data available offline. Live lookups always go to the network.
const V = 'windsock-4';
const FILES = ['./', 'css/app.css', 'js/app.js', 'js/api.js', 'js/map.js', 'js/model.js', 'js/store.js', 'js/util.js', 'js/views.js', 'lib/d3-array.min.js', 'lib/d3-geo.min.js', 'lib/topojson-client.min.js', 'data/airports.json', 'data/airlines.json', 'data/countries-110m.json', 'data/countries-50m.json', 'icons/icon.svg', 'fonts/b612-latin-400-normal.woff2', 'fonts/b612-latin-700-normal.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('windsock-') && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(V).then(x => x.put(e.request, c))); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.matchAll({ type: 'window' }).then(w => w[0] ? w[0].focus().then(c => c.navigate(e.notification.data)) : clients.openWindow(e.notification.data))); });
