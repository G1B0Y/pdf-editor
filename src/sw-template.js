/* Pliego's service worker. Generated at build time from src/sw-template.js; do not edit dist/sw.js. */
const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;
const SHELL = `pliego-shell-${VERSION}`;
// The OCR engine is large and changes rarely: it is kept across app versions, once it was used.
const OCR = "pliego-ocr-1";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("pliego-") && key !== SHELL && key !== OCR) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

// The page asks for this when the person chooses to update.
self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") self.skipWaiting();
});

async function cacheFirst(cacheName, request) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes("/ocr/")) {
    event.respondWith(cacheFirst(OCR, request));
    return;
  }
  if (request.mode === "navigate") {
    // The newest page when online; the kept one when not.
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(new URL("index.html", self.registration.scope), { ignoreVary: true })) ?? Response.error()),
    );
    return;
  }
  // ignoreVary: some servers vary on headers that differ between the precache request and the page's own.
  event.respondWith(caches.match(request, { ignoreVary: true }).then((hit) => hit ?? fetch(request)));
});
