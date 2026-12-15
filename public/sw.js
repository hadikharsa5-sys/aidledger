// Offline app shell (HK-23).
// Pages: network first, so there is always fresh data when there is signal.
// The pickup screen is also kept, and shown from the cache when there isn't.
// /_next/static files never change once built, so they come from the cache.
// Cache names start with "aidledger-": the login page deletes them all.

const PAGES = "aidledger-pages-v1";
const STATIC = "aidledger-static-v1";
const KEPT_PAGES = [/^\/rounds\/[^/]+\/scan$/];

const OFFLINE_HTML = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No signal · AidLedger</title>
<body style="font-family:system-ui,sans-serif;max-width:28rem;margin:3rem auto;padding:0 1rem">
<h1>No signal</h1><p>This page needs a connection. The pickup screen of a round you opened today still works: go back to it, or try again when the signal is back.</p>
</body></html>`;

const isKept = (url) => KEPT_PAGES.some((re) => re.test(url.pathname));
const isStatic = (url) => url.pathname.startsWith("/_next/static/");

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("aidledger-") && key !== PAGES && key !== STATIC) await caches.delete(key);
      }
      await self.clients.claim();
    })()
  );
});

async function keepPage(request, response) {
  if (!response.ok || response.redirected || response.type !== "basic") return;
  const cache = await caches.open(PAGES);
  await cache.put(new URL(request.url).pathname, response);
}

async function networkFirst(request) {
  const url = new URL(request.url);
  try {
    // no-store: Back and Forward would otherwise take the page from the
    // browser's cache, as it was before a logout.
    const response = await fetch(request, { cache: "no-store" });
    if (isKept(url)) await keepPage(request, response.clone());
    return response;
  } catch {
    const cached = isKept(url) ? await caches.match(url.pathname, { cacheName: PAGES }) : undefined;
    return cached ?? new Response(OFFLINE_HTML, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request, { cacheName: STATIC });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(STATIC);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isStatic(url)) event.respondWith(cacheFirst(request));
  else if (request.mode === "navigate") event.respondWith(networkFirst(request));
});

// The pickup screen sends the files it loaded before this worker was in
// charge, and its own address, so they are all there for the first offline use.
self.addEventListener("message", (event) => {
  if (event.origin && event.origin !== self.location.origin) return;
  const { type, page, files } = event.data ?? {};
  if (type !== "keep") return;
  event.waitUntil(
    (async () => {
      const staticCache = await caches.open(STATIC);
      for (const file of Array.isArray(files) ? files : []) {
        const url = new URL(file, self.location.origin);
        if (url.origin !== self.location.origin || !isStatic(url) || (await staticCache.match(url.href))) continue;
        try {
          const response = await fetch(url.href);
          if (response.ok) await staticCache.put(url.href, response);
        } catch {}
      }
      if (typeof page === "string") {
        const url = new URL(page, self.location.origin);
        if (url.origin === self.location.origin && isKept(url)) {
          try {
            await keepPage(new Request(url.href), await fetch(url.href, { credentials: "same-origin" }));
          } catch {}
        }
      }
    })()
  );
});
