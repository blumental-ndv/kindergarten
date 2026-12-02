const prefix = 'kindergarten-static-';
const cacheName = prefix + '4';
const shell = ['./', './index.html', './style.css', './app.mjs', './model.mjs', './pdf.mjs',
  './support.mjs', './names.mjs', './vendor/petrovich.mjs', './app.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    // Refresh all files together during service worker updates.
    if (request.mode === 'navigate') return await cache.match('./') ?? fetch(request);
    return await cache.match(request) ?? fetch(request);
  })());
});
