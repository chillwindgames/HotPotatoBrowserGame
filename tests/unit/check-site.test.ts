import { describe, expect, it } from "vitest";
import { checkSite } from "../../scripts/check-site.ts";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const secure = {
  "content-security-policy": "default-src 'self'",
  "strict-transport-security": "max-age=1",
  "x-content-type-options": "nosniff",
};

type Page = { status?: number; body?: string; headers?: Record<string, string> };

function site(overrides: Record<string, Page | "unreachable"> = {}) {
  const pages: Record<string, Page | "unreachable"> = {
    "/": { body: '<div id="app"></div>' },
    "/privacy": { body: "privacy" },
    "/.well-known/security.txt": { body: "Contact: x\nExpires: 2027-11-01T00:00:00.000Z\n" },
    "/api/health": { body: '{"ok":true,"checks":{"redis":"ok"}}' },
    "/api/health/full": { body: '{"ok":true,"checks":{"database":"ok"}}' },
    ...overrides,
  };
  const asked: string[] = [];
  const fetchImpl = (async (url: URL) => {
    asked.push(url.pathname);
    const p = pages[url.pathname]!;
    if (p === "unreachable") throw new Error("network");
    return new Response(p.body ?? "", { status: p.status ?? 200, headers: { ...secure, ...p.headers } });
  }) as unknown as typeof fetch;
  return { asked, check: (full = false) => checkSite("https://game.test", full, fetchImpl, NOW) };
}

describe("live site check", () => {
  it("passes a healthy site, and the quick check stays away from the database", async () => {
    const s = site();
    expect(await s.check()).toEqual([]);
    expect(s.asked).toEqual(["/", "/api/health"]);
    expect(await site().check(true)).toEqual([]);
  });

  it("names every failed health check", async () => {
    const body = '{"ok":false,"checks":{"redis":"ok","database":"down","ladderStock":"low"}}';
    const problems = await site({ "/api/health/full": { status: 503, body } }).check(true);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^database: down/);
    expect(problems[1]).toMatch(/^ladderStock: low/);
  });

  it("reports a site that is down, broken or not ours", async () => {
    expect(await site({ "/": "unreachable" }).check()).toEqual(["/ could not be reached"]);
    expect(await site({ "/": { body: "parked" } }).check()).toHaveLength(1);
    expect(await site({ "/api/health": { status: 500, body: "<html>" } }).check()).toEqual(["/api/health answered 500"]);
    expect(await site({ "/api/health": { status: 503, body: '{"error":"unavailable"}' } }).check()).toHaveLength(1);
  });

  it("reports a cookie set on a plain visit, a lost security header and an expiring security.txt", async () => {
    expect((await site({ "/": { body: '<div id="app"></div>', headers: { "set-cookie": "a=b" } } }).check())[0]).toMatch(/cookie/);
    const noCsp = site({ "/": { body: '<div id="app"></div>', headers: { "content-security-policy": "" } } });
    expect((await noCsp.check())[0]).toMatch(/content-security-policy/);
    const old = site({ "/.well-known/security.txt": { body: "Expires: 2027-01-05T00:00:00.000Z" } });
    expect((await old.check(true))[0]).toMatch(/security\.txt/);
  });
});
