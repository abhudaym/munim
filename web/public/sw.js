/* Munim service worker: makes the app open without the laptop.
   - the app shell and static files are saved on the phone
   - API reads try the laptop first, then fall back to the last saved answer (marked with x-munim-cached-at)
   Writes are never handled here; the page queues those itself (src/offline.ts). */
const VERSION = "v1";
const SHELL = `munim-shell-${VERSION}`;
const DATA = `munim-data-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      const html = await fetch("/index.html", { cache: "reload" });
      const text = await html.clone().text();
      await cache.put("/index.html", html);
      const urls = new Set(["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"]);
      for (const m of text.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) urls.add(m[1]);
      await Promise.all([...urls].map((u) => cache.add(u).catch(() => undefined)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== SHELL && k !== DATA) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

const stamp = async (res) => {
  const headers = new Headers(res.headers);
  headers.set("x-munim-cached-at", headers.get("x-munim-cached-at") || new Date().toISOString());
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers });
};

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/api/")) {
    if (url.pathname === "/api/health" || url.pathname === "/api/auth/check") return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(DATA);
        try {
          const res = await fetch(req);
          if (res.ok) await cache.put(url.pathname + url.search, await stamp(res.clone()));
          return res;
        } catch (err) {
          const saved = await cache.match(url.pathname + url.search);
          if (saved) return saved;
          throw err;
        }
      })(),
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(async () => (await caches.match("/index.html")) || Response.error()),
    );
    return;
  }

  // static files: saved copy first, refreshed in the background for the unhashed ones
  event.respondWith(
    (async () => {
      const cache = await caches.open(SHELL);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/models/") || url.pathname.startsWith("/icons/"))) {
        cache.put(req, res.clone());
      }
      return res;
    })(),
  );
});
