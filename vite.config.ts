import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const contactEmail = process.env.CONTACT_EMAIL?.trim() ?? "";
// Absolute site URL for social previews. Vercel provides the production domain at build time.
const siteUrl =
  process.env.SITE_URL?.replace(/\/$/, "") ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Fills in build-time values in the HTML pages. Nothing personal is committed to the repository. */
function htmlValues(): Plugin {
  const contactLink = contactEmail
    ? `<a href="mailto:${escapeHtml(contactEmail)}">${escapeHtml(contactEmail)}</a>`
    : `the address in <a href="https://github.com/chillwindgames/HotPotatoBrowserGame#17-contact">our README</a>`;
  return {
    name: "hot-potato-html-values",
    transformIndexHtml(html) {
      return html.replaceAll("__SITE_URL__", siteUrl).replaceAll("%CONTACT_LINK%", contactLink);
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: ".well-known/security.txt", source: securityTxt(new Date()) });
    },
  };
}

/** Files outside assets/ that the app needs offline. Pages are listed by the address they are served at. */
const SHELL_PAGES: Record<string, string> = {
  "/": "index.html",
  "/privacy": "privacy.html",
  "/manifest.webmanifest": "manifest.webmanifest",
  "/favicon.png": "favicon.png",
  "/theme.js": "theme.js",
};

/**
 * Writes dist/sw.js with the finished build's file list. The version is a hash of
 * the files, so a deploy that changes nothing in the app costs returning players no downloads.
 */
function serviceWorker(): Plugin {
  let outDir = "";
  return {
    name: "hot-potato-service-worker",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      const assets = readdirSync(join(outDir, "assets")).sort();
      const files: Record<string, string> = {
        ...SHELL_PAGES,
        ...Object.fromEntries(assets.map((f) => [`/assets/${f}`, `assets/${f}`])),
      };
      const source = readFileSync(resolve(import.meta.dirname, "src/client/sw.js"), "utf8");
      const hash = createHash("sha256").update(source);
      for (const [url, file] of Object.entries(files)) hash.update(url).update(readFileSync(join(outDir, file)));
      const worker = source
        .replace("__SHELL_VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__SHELL_FILES__", JSON.stringify(Object.keys(files), null, 2));
      writeFileSync(join(outDir, "sw.js"), worker);
    },
  };
}

/** security.txt (RFC 9116). Expires must be under a year away, so it is regenerated on every build. */
export function securityTxt(now: Date): string {
  const expires = new Date(now.getTime() + 330 * 86_400_000).toISOString();
  const lines = [
    ...(contactEmail ? [`Contact: mailto:${contactEmail}`] : []),
    "Contact: https://github.com/chillwindgames/HotPotatoBrowserGame/security/advisories/new",
    `Expires: ${expires}`,
    "Preferred-Languages: en, fi",
    ...(siteUrl ? [`Canonical: ${siteUrl}/.well-known/security.txt`] : []),
    "Policy: https://github.com/chillwindgames/HotPotatoBrowserGame/blob/main/SECURITY.md",
    "",
  ];
  return lines.join("\n");
}

export default defineConfig({
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  define: { __CONTACT_EMAIL__: JSON.stringify(contactEmail) },
  plugins: [htmlValues(), serviceWorker()],
  build: {
    target: "es2022",
    outDir: "dist",
    assetsInlineLimit: 0, // keep every asset a file: the CSP allows no inline data for scripts or styles
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        privacy: resolve(import.meta.dirname, "privacy.html"),
      },
    },
  },
});
