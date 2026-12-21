import { describe, expect, it, vi } from "vitest";
import { cleanDisplayName, cleanLeagueName, isBlocked } from "../../src/server/names.ts";
import { MemoryRateLimiter, UpstashRateLimiter } from "../../src/server/ratelimit.ts";

describe("display names", () => {
  it("accepts ordinary names in any script", () => {
    expect(cleanDisplayName("Lauri")).toEqual({ ok: true, name: "Lauri" });
    expect(cleanDisplayName("  Mäkinen   T. ")).toEqual({ ok: true, name: "Mäkinen T." });
    expect(cleanDisplayName("Йоко")).toEqual({ ok: true, name: "Йоко" });
    expect(cleanDisplayName("spud_99")).toEqual({ ok: true, name: "spud_99" });
  });

  it("rejects wrong lengths, markup, emoji and links", () => {
    expect(cleanDisplayName("a").ok).toBe(false);
    expect(cleanDisplayName("x".repeat(21)).ok).toBe(false);
    expect(cleanDisplayName("<script>").ok).toBe(false);
    expect(cleanDisplayName("potato 🥔").ok).toBe(false);
    expect(cleanDisplayName("spud.com").ok).toBe(false);
    expect(cleanDisplayName("-dash").ok).toBe(false);
  });

  it("blocks abuse, including look-alike spellings", () => {
    expect(isBlocked("f.u.c.k")).toBe(true);
    expect(isBlocked("sh1t")).toBe(true);
    expect(isBlocked("Hitler99")).toBe(true);
    expect(isBlocked("HotPotato Admin")).toBe(true);
    expect(cleanDisplayName("Admin").ok).toBe(false);
  });

  it("does not block innocent names that contain a short bad word", () => {
    expect(isBlocked("Grapefruit")).toBe(false);
    expect(isBlocked("Spice Girl")).toBe(false);
    expect(isBlocked("Scunthorpe")).toBe(false);
    expect(isBlocked("Mitshita")).toBe(false);
  });

  it("allows longer league names", () => {
    expect(cleanLeagueName("The Friday Office Quiz Crew").ok).toBe(true);
    expect(cleanLeagueName("x".repeat(31)).ok).toBe(false);
  });
});

describe("memory rate limiter", () => {
  it("allows up to max hits per window, then resets", async () => {
    let now = 0;
    const l = new MemoryRateLimiter(() => now);
    expect(await l.hit("k", 2, 60)).toBe(true);
    expect(await l.hit("k", 2, 60)).toBe(true);
    expect(await l.hit("k", 2, 60)).toBe(false);
    expect(await l.hit("other", 2, 60)).toBe(true);
    now = 60_000;
    expect(await l.hit("k", 2, 60)).toBe(true);
  });
});

describe("Upstash rate limiter", () => {
  it("sends one EVAL command and compares the count", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ result: 3 })));
    const l = new UpstashRateLimiter("https://redis.example", "token", fetchMock as unknown as typeof fetch);
    expect(await l.hit("ans:p1", 2, 60)).toBe(false);
    expect(await l.hit("ans:p1", 3, 60)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://redis.example");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token");
    const body = JSON.parse(init.body as string);
    expect(body[0]).toBe("EVAL");
    expect(body[3]).toBe("rl:ans:p1");
    expect(body[4]).toBe("60");
  });

  it("fails open when Redis is down", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network");
    });
    const l = new UpstashRateLimiter("https://redis.example", "t", failing as unknown as typeof fetch);
    expect(await l.hit("k", 1, 60)).toBe(true);
    const http500 = vi.fn(async () => new Response("no", { status: 500 }));
    expect(await new UpstashRateLimiter("u", "t", http500 as unknown as typeof fetch).hit("k", 1, 60)).toBe(true);
  });
});
