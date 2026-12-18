const prefix = 'kindergarten-static-';
const cacheName = prefix + '31';
const shell = ['./', './index.html', './style.css', './app.mjs', './model.mjs', './pdf.mjs',
  './support.mjs', './mini-app.mjs', './names.mjs', './vendor/petrovich.mjs', './app.webmanifest', './icon-192.png', './icon-512.png',
  './new-year.webp'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shell.map(path => new Request(path, { cache: 'reload' })));
    // Switch the worker after the complete release is cached. Open forms stay in place.
    await self.skipWaiting();
  })());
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
  if (new URL(request.url).pathname.endsWith('/metrika.html')) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    // Refresh all files together during service worker updates.
    if (request.mode === 'navigate') return await cache.match('./') ?? fetch(request);
    return await cache.match(request) ?? fetch(request);
  })());
});
