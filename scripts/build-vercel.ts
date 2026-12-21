/**
 * Produces Vercel's Build Output API v3 in .vercel/output:
 *   static/     the Vite build (no game content inside)
 *   functions/api.func/   the whole API as one Node.js function, pinned to Frankfurt (fra1)
 *   config.json  routes, security headers and the daily cron job
 * See https://vercel.com/docs/build-output-api
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import { ASSET_CACHE, PAGE_CACHE, PAGE_CACHE_PATHS, SECURITY_HEADERS } from "../src/server/headers.ts";
import { oldAddressRedirect } from "../src/server/old-address.ts";

const root = join(import.meta.dirname, "..");
const out = join(root, ".vercel", "output");
const dist = join(root, "dist");

if (!existsSync(join(dist, "index.html"))) {
  console.error("Run the client build first (npm run build).");
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "static"), { recursive: true });
cpSync(dist, join(out, "static"), { recursive: true });

if (!existsSync(join(dist, ".well-known", "security.txt"))) {
  console.error("dist/.well-known/security.txt is missing: the client build must generate it.");
  process.exit(1);
}

// Bundle the API into one self-contained ES module.
const fnDir = join(out, "functions", "api.func");
await build({
  configFile: false,
  logLevel: "warn",
  build: {
    ssr: join(root, "src", "server", "vercel-entry.ts"),
    outDir: fnDir,
    emptyOutDir: true,
    target: "node22",
    minify: false,
    sourcemap: false,
    copyPublicDir: false,
    rollupOptions: { output: { format: "es", entryFileNames: "index.mjs", codeSplitting: false } },
  },
  ssr: { noExternal: true, target: "node" },
});
writeFileSync(
  join(fnDir, ".vc-config.json"),
  JSON.stringify(
    {
      runtime: "nodejs22.x",
      handler: "index.mjs",
      launcherType: "Nodejs",
      shouldAddHelpers: false,
      maxDuration: 10,
      regions: ["fra1"],
    },
    null,
    2,
  ),
);

const config = {
  version: 3,
  routes: [
    ...oldAddressRedirect(process.env.SITE_URL),
    { src: "^/assets/(.*)$", headers: { "Cache-Control": ASSET_CACHE }, continue: true },
    { src: "^/sw\\.js$", headers: { "Cache-Control": "no-cache" }, continue: true },
    { src: PAGE_CACHE_PATHS, headers: { "Cache-Control": PAGE_CACHE }, continue: true },
    { src: "^/(.*)$", headers: SECURITY_HEADERS, continue: true },
    { src: "^/privacy/?$", dest: "/privacy.html" },
    { handle: "filesystem" },
    { src: "^/api(/.*)?$", dest: "/api" },
    // A missing asset must not be remembered for a year, so the 404 page sets its own caching.
    { src: "^/.*$", dest: "/index.html", status: 404, headers: { "Cache-Control": PAGE_CACHE } },
  ],
  // Publishes due ladders and enforces data retention. Hobby plan: once a day.
  crons: [{ path: "/api/cron/daily", schedule: "5 0 * * *" }],
};
writeFileSync(join(out, "config.json"), JSON.stringify(config, null, 2));
console.log("Wrote .vercel/output");
