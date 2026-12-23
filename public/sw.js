// Keeps the app and its thumbnails on the phone, so opening it does not wait for the network.
// Recipe data is saved separately, by app.js.
const SHELL = 'rb-shell-v1';
const THUMBS = 'rb-thumbs-v1';
const FILES = ['/', '/style.css', '/app.js', '/groups.js', '/search.js', '/tags.js', '/store.js', '/sources.js', '/editor.js', '/edittext.js', '/lookalike.js', '/theme.js'];

// Fetches every file before saving any, so a half-finished download never mixes two versions.
// Returns true if something differs from the copy that was saved before.
async function update() {
  const fresh = await Promise.all(FILES.map(async (path) => {
    const res = await fetch(path, { cache: 'no-cache' });
    // Never save the "locked" page, an error or a redirect.
    if (!res.ok || res.redirected) throw new Error(`${path}: ${res.status}`);
    return [path, res];
  }));
  const cache = await caches.open(SHELL);
  let changed = false;
  for (const [path, res] of fresh) {
    const old = await cache.match(path);
    if (old && (await old.text()) !== (await res.clone().text())) changed = true;
  }
  for (const [path, res] of fresh) await cache.put(path, res);
  return changed;
}

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(update()); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// The page asks for this once it has loaded, never while it is still loading its files.
self.addEventListener('message', (e) => {
  if (e.data !== 'update') return;
  e.waitUntil(update().then((changed) => e.ports[0]?.postMessage(changed), () => e.ports[0]?.postMessage(false)));
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  // The Home Screen icon may carry ?key=..., so match the path only.
  if (FILES.includes(url.pathname)) {
    e.respondWith(caches.match(url.pathname, { cacheName: SHELL }).then((hit) => hit || fetch(request)));
  } else if (/^\/img\/[0-9a-f]+-thumb\.jpg$/.test(url.pathname)) {
    e.respondWith(caches.open(THUMBS).then(async (cache) => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const res = await fetch(request);
      if (res.ok) await cache.put(request, res.clone());
      return res;
    }));
  }
});
