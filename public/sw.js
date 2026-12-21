/*
 * Hot Potato service worker: caches the app shell so the game opens instantly
 * and works offline once loaded. It never caches /api responses, which carry
 * game content and scores (README section 6).
 */
const CACHE = "hp-shell-v2";
const SHELL = [
  "/",
  "/privacy",
  "/manifest.webmanifest",
  "/favicon.png",
  "/theme.js",
  "/art/grain.webp",
  "/art/calm.webp",
  "/art/nervous.webp",
  "/art/panicked.webp",
  "/art/explosion.webp",
  "/art/cooled.webp",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // never cache game content

  if (req.mode === "navigate") {
    // Network first for pages, so a new version shows up straight away.
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match("/"))),
    );
    return;
  }

  // Hashed build assets and art never change under the same name: cache first.
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/art/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
