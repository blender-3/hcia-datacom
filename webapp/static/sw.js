// static/sw.js —— PWA 离线缓存（仅同源 GET，缓存优先 + 网络回填）
const CACHE = 'hcia-v1';
const ASSETS = [
  './', './index.html', './practice.html', './cards.html', './review.html',
  './map.html', './guide.html', './wrong.html', './report.html', './mock.html',
  './story.html', './assets/style.css', './assets/stepper.js',
  './manifest.webmanifest', './icon.svg'
];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then(function (hit) {
    if (hit) return hit;
    return fetch(e.request).then(function (res) {
      if (res.ok && e.request.url.indexOf(self.location.origin) === 0) {
        var cp = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, cp); });
      }
      return res;
    }).catch(function () { return caches.match('./index.html'); });
  }));
});
