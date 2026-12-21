import { describe, expect, it, vi } from "vitest";
import { cleanDisplayName, displayableName, isBlocked } from "../../src/server/names.ts";
import { MemoryRateLimiter, UpstashRateLimiter } from "../../src/server/ratelimit.ts";

describe("display names", () => {
  it("accepts ordinary names", () => {
    expect(cleanDisplayName("Lauri")).toEqual({ ok: true, name: "Lauri" });
    expect(cleanDisplayName("  Mäkinen   T. ")).toEqual({ ok: true, name: "Mäkinen T." });
    expect(cleanDisplayName("Zoë O'Brien")).toEqual({ ok: true, name: "Zoë O'Brien" });
    expect(cleanDisplayName("spud_99")).toEqual({ ok: true, name: "spud_99" });
    expect(cleanDisplayName("Åsa-Lena")).toEqual({ ok: true, name: "Åsa-Lena" });
  });

  it("rejects wrong lengths, markup, emoji, other scripts and invisible tricks", () => {
    expect(cleanDisplayName("a").ok).toBe(false);
    expect(cleanDisplayName("x".repeat(21)).ok).toBe(false);
    expect(cleanDisplayName("<script>").ok).toBe(false);
    expect(cleanDisplayName("potato 🥔").ok).toBe(false);
    expect(cleanDisplayName("-dash").ok).toBe(false);
    expect(cleanDisplayName("1234").ok).toBe(false); // needs a letter
    // Cyrillic look-alikes could spell blocked words past the filter.
    expect(cleanDisplayName("Йоко").ok).toBe(false);
    expect(cleanDisplayName("fuсk").ok).toBe(false); // Cyrillic с
    // Zero-width characters are removed before checking.
    expect(cleanDisplayName("fu\u200Bck").ok).toBe(false);
    // Combining marks stacked on letters (zalgo text).
    expect(cleanDisplayName("spu\u0336\u0336d").ok).toBe(false);
    // Full-width letters fold to plain ones first.
    expect(cleanDisplayName("ｆｕｃｋ").ok).toBe(false);
  });

  it("rejects links and contact details", () => {
    expect(cleanDisplayName("spud.com").ok).toBe(false);
    expect(cleanDisplayName("www spud").ok).toBe(false);
    expect(cleanDisplayName("spud dot com").ok).toBe(false);
    expect(cleanDisplayName("call 0401234567").ok).toBe(false);
    expect(cleanDisplayName("Spud 2026").ok).toBe(true);
  });

  const blocked = [
    "fuck", "f.u.c.k", "f u c k", "FUUUUCK", "fvck you", "phuck", "Motherfucker", "sh1t", "5hit", "Shit Head",
    "b1tch", "a55", "Big Dick", "c0ck", "cunt", "Cunts", "wanker", "p0rn star", "Sexy Spud", "nudes",
    "n1gger", "niiigga", "faggot", "f4g", "tranny", "retard", "kike", "Spic", "chink", "coon", "paki",
    "Hitler99", "Heil", "Nazi Spud", "kkk", "spud 1488", "14 88", "white power",
    "rapist", "rape", "pedo", "kys", "kill yourself", "suicide",
    "vittu", "perkele", "paska", "huora", "kyrpä", "saatana", "scheisse", "puta", "merde", "cazzo",
    "Admin", "Spudfuse", "HotPotato Admin", "Hot Potato", "Moderator", "official spud", "Support", "System",
  ];
  for (const name of blocked) {
    it(`blocks "${name}"`, () => {
      expect(isBlocked(name) || !cleanDisplayName(name).ok).toBe(true);
    });
  }

  const allowed = [
    "Grapefruit", "Spice Girl", "Scunthorpe", "Mitshita", "Therapist", "Raccoon", "Essex", "Sussex",
    "Cockburn", "Dickens", "Penistone", "Classic", "Hancock", "Shiitake", "Assassin", "Bass Player",
    "Analysis", "Cumberland", "Nigeria", "Niger", "Grape Ape", "Scrapbook", "Passion", "Mass Effect",
    "Shitake Sam", "Potato Pete", "Spud Lord", "Lauri", "Dev Patel", "Arsenal fan", "Peacock",
  ];
  for (const name of allowed) {
    it(`allows "${name}"`, () => {
      expect(isBlocked(name)).toBe(false);
      expect(cleanDisplayName(name).ok).toBe(true);
    });
  }

  it("hides stored names that today's filter would refuse", () => {
    expect(displayableName("Spud")).toBe("Spud");
    expect(displayableName("fuck")).toBeNull();
    expect(displayableName(null)).toBeNull();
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

  it("keeps limiting on its own when Redis is down, instead of letting everything through", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network");
    });
    const l = new UpstashRateLimiter("https://redis.example", "t", failing as unknown as typeof fetch);
    expect(await l.hit("k", 2, 60)).toBe(true);
    expect(await l.hit("k", 2, 60)).toBe(true);
    expect(await l.hit("k", 2, 60)).toBe(false);
    const http500 = vi.fn(async () => new Response("no", { status: 500 }));
    const l500 = new UpstashRateLimiter("u", "t", http500 as unknown as typeof fetch);
    expect(await l500.hit("k", 1, 60)).toBe(true);
    expect(await l500.hit("k", 1, 60)).toBe(false);
  });
});
