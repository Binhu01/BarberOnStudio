// Barber-On Studio — Service Worker
// Only public static files belong in the offline cache.

const CACHE_NAME = "barberon-v3-static-only";
const STATIC_ASSETS = ["/manifest.json", "/icon-192.png", "/icon-512.png", "/favicon.ico"];

// Install: cache static assets
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)));
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      ),
  );
  self.clients.claim();
});

// Authenticated pages, RSC and API responses always use the network.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    event.request.mode === "navigate" ||
    url.origin !== self.location.origin ||
    (!STATIC_ASSETS.includes(url.pathname) && !url.pathname.startsWith("/_next/static/"))
  )
    return;

  // Cache-first for static assets
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      const policy = response.headers.get("cache-control") || "";
      if (response.ok && !response.redirected && !/\b(?:private|no-store)\b/i.test(policy)) {
        await cache.put(event.request, response.clone());
      }
      return response;
    }),
  );
});
