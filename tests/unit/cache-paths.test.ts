import { describe, expect, it } from "vitest";
import { PAGE_CACHE_PATHS } from "../../src/server/headers.ts";

describe("which paths browsers must recheck on every visit", () => {
  const recheck = (path: string) => new RegExp(PAGE_CACHE_PATHS).test(path);

  it("covers pages and files without a hash in their name", () => {
    for (const p of ["/", "/privacy", "/theme.js", "/favicon.png", "/manifest.webmanifest", "/no-such-page"]) {
      expect(recheck(p), p).toBe(true);
    }
  });

  it("leaves out paths with their own cache rule, which it would otherwise override", () => {
    for (const p of ["/assets/main-BE8gQQbz.js", "/assets/calm-DHqMN9bW.webp", "/sw.js", "/api/run/state"]) {
      expect(recheck(p), p).toBe(false);
    }
  });
});
