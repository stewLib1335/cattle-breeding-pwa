const scope = self.registration.scope;
const namespace = 'cattle-breeding:' + scope + ':';
const cacheName = namespace + 'v2';
const entry = new URL('./index.html', scope).href;
const resources = [
  'index.html', 'styles.css', 'app.mjs', 'domain.mjs', 'storage.mjs', 'export.mjs', 'manifest.webmanifest',
  ...['icon-192.png', 'icon-512.png', 'pasture.webp'].map(file => 'assets/' + file),
  ...['home', 'activity', 'calendar', 'cow', 'settings', 'plus', 'clipboard', 'chevron',
    'check', 'close', 'search', 'download', 'upload', 'crosshair'].map(name => 'assets/ui-' + name + '.png'),
].map(path => new URL(path, scope).href);
const cachedResources = new Set(resources);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(resources.map(url => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(namespace) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url = request.url;
  if (request.mode === 'navigate' && [scope, entry].includes(url.split('?')[0])) url = entry;
  if (!cachedResources.has(url)) return;
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(url)) || fetch(request)));
});
