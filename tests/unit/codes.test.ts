import { describe, expect, it } from "vitest";
import { randomCode } from "../../src/server/http.ts";

describe("randomCode", () => {
  it("has the requested length and only unambiguous characters", () => {
    for (const n of [8, 10, 12]) {
      const code = randomCode(n);
      expect(code).toMatch(new RegExp(`^[23456789abcdefghjkmnpqrstuvwxyz]{${n}}$`));
    }
  });

  it("uses every character about equally often (no modulo bias)", () => {
    const counts = new Map<string, number>();
    const codes = 10_000;
    for (let i = 0; i < codes; i++) for (const c of randomCode(12)) counts.set(c, (counts.get(c) ?? 0) + 1);
    expect(counts.size).toBe(31);
    // Unbiased: about 3,871 each (standard deviation about 62). Modulo bias would put
    // the first 8 characters near 4,219 and the rest near 3,750, beyond this tolerance.
    const mean = (codes * 12) / 31;
    for (const n of counts.values()) expect(Math.abs(n - mean)).toBeLessThan(250);
  });
});

describe("log redaction", () => {
  it("removes player ids, IP addresses and e-mail addresses", async () => {
    const { redact } = await import("../../src/server/http.ts");
    const line = redact("player 2f1c9a3e-1b2c-4d5e-8f90-123456789abc from 203.0.113.7 and 2001:db8::1 mail a.b@example.com");
    expect(line).not.toMatch(/2f1c9a3e|203\.0\.113|2001:db8|example\.com/);
    expect(line).toContain("<id>");
  });
});
