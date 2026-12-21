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
