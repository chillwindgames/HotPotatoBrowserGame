/*
 * Hot Potato service worker: caches the app shell so the game opens instantly
 * and works offline once loaded. It never caches /api responses, which carry
 * game content and scores (README section 6).
 *
 * vite.config.ts fills in the two placeholders on every build: the list of
 * files the build made, and a version that changes only when one of them does.
 * Each version keeps one complete, matching set of files and removes the last.
 */
const CACHE = "hp-shell-__SHELL_VERSION__";
const SHELL = __SHELL_FILES__;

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
    Promise.all([
      caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
      // Lets the browser request the page while this worker is still starting up.
      self.registration.navigationPreload && self.registration.navigationPreload.enable(),
    ]).then(() => self.clients.claim()),
  );
});

async function page(event, path) {
  // Network first for pages, so a new version shows up straight away.
  try {
    return (await event.preloadResponse) || (await fetch(event.request));
  } catch (e) {
    const saved = (await caches.match(path)) || (await caches.match("/"));
    if (saved) return saved;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // never cache game content

  if (req.mode === "navigate") {
    event.respondWith(page(event, url.pathname));
    return;
  }

  // The files in this version's list never change, so they come from the cache.
  if (SHELL.includes(url.pathname)) {
    event.respondWith(caches.match(url.pathname).then((hit) => hit || fetch(req)));
  }
});
