/**
 * Local server: the app and the API on one origin, like production.
 *
 *   npm run dev       Vite with hot reload, plus the API
 *   npm run preview   the production build in dist/, with production security headers (used by the e2e tests)
 *
 * Without DATABASE_URL the API uses an in-memory store with the FAKE sample ladder.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import { extname, join, normalize } from "node:path";
import { buildDeps } from "../src/server/config.ts";
import { ASSET_CACHE, PAGE_CACHE, SECURITY_HEADERS } from "../src/server/headers.ts";
import { handle } from "../src/server/http.ts";
import { sendWebResponse, toWebRequest } from "../src/server/node-adapter.ts";

const root = join(import.meta.dirname, "..");
const useDist = process.argv.includes("--dist");
const port = Number(process.env.PORT ?? (useDist ? 4173 : 5173));
const deps = buildDeps(process.env);
const origin = `http://localhost:${port}`;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

/** The same headers production sends on every response, minus the two that need HTTPS. */
function setSecurityHeaders(res: http.ServerResponse) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    // HSTS and upgrade-insecure-requests make no sense on plain-http localhost.
    if (k === "Strict-Transport-Security") continue;
    res.setHeader(k, k === "Content-Security-Policy" ? v.replace("; upgrade-insecure-requests", "") : v);
  }
}

async function api(req: http.IncomingMessage, res: http.ServerResponse) {
  if (useDist) setSecurityHeaders(res);
  const request = await toWebRequest(req, origin);
  await sendWebResponse(res, await handle(request, deps));
}

function serveDist(req: http.IncomingMessage, res: http.ServerResponse) {
  const dist = join(root, "dist");
  let path = decodeURIComponent(new URL(req.url ?? "/", origin).pathname);
  if (path === "/") path = "/index.html";
  if (path === "/privacy" || path === "/privacy/") path = "/privacy.html";
  const file = normalize(join(dist, path));
  const ok = file.startsWith(dist) && existsSync(file) && statSync(file).isFile();
  const target = ok ? file : join(dist, "index.html");
  setSecurityHeaders(res);
  res.setHeader("Content-Type", TYPES[extname(target)] ?? "application/octet-stream");
  res.setHeader("Cache-Control", ok && path.startsWith("/assets/") ? ASSET_CACHE : PAGE_CACHE);
  res.statusCode = ok ? 200 : 404;
  createReadStream(target).pipe(res);
}

if (useDist) {
  if (!existsSync(join(root, "dist", "index.html"))) {
    console.error("No build found. Run npm run build first.");
    process.exit(1);
  }
  http
    .createServer((req, res) => {
      if (req.url?.startsWith("/api/") || req.url === "/api") void api(req, res);
      else serveDist(req, res);
    })
    .listen(port, () => console.log(`Hot Potato (production build) on ${origin}`));
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({ root, server: { middlewareMode: true }, appType: "mpa" });
  http
    .createServer((req, res) => {
      if (req.url?.startsWith("/api/")) return void api(req, res);
      if (req.url === "/privacy" || req.url === "/privacy/") req.url = "/privacy.html";
      vite.middlewares(req, res, () => {
        res.statusCode = 404;
        res.end("Not found");
      });
    })
    .listen(port, () => console.log(`Hot Potato (dev) on ${origin}`));
}
