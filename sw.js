/* GoldPulse service worker: מאפשר התקנה כאפליקציה, עבודה בלי רשת להצגת המעטפת, והתראות */
const CACHE = 'goldpulse-v1';
const SHELL = ['./', 'index.html', 'css/style.css', 'js/indicators.js', 'js/strategies.js', 'js/feed.js', 'js/app.js',
  'js/vendor/lightweight-charts.standalone.production.js', 'icons/icon.svg', 'icons/icon-192.png', 'manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// קבצי האתר: קודם רשת (כדי לקבל עדכונים), ואם אין רשת — מהמטמון. נתוני מחיר לא נשמרים.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request))
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
