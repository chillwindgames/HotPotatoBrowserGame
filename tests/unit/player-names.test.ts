import { describe, expect, it } from "vitest";
import { cleanDisplayName, NAME_MAX } from "../../src/server/names.ts";
import { ADJECTIVES, NOUNS, PLAYER_NAME_RE, randomPlayerName, secureIndex } from "../../src/server/player-names.ts";

describe("random player names", () => {
  it("every word pair is clean, short enough and well formed, with any number", () => {
    for (const adj of ADJECTIVES) {
      for (const noun of NOUNS) {
        for (const n of [1000, 4821, 9999]) {
          const name = `${adj} ${noun} ${n}`;
          expect(name.length, name).toBeLessThanOrEqual(NAME_MAX);
          expect(name, name).toMatch(PLAYER_NAME_RE);
          expect(cleanDisplayName(name), name).toEqual({ ok: true, name });
        }
      }
    }
  });

  it("has no duplicate words, so every combination is distinct", () => {
    expect(new Set(ADJECTIVES).size).toBe(ADJECTIVES.length);
    expect(new Set(NOUNS).size).toBe(NOUNS.length);
    // Enough names that a clash between two players is rare.
    expect(ADJECTIVES.length * NOUNS.length * 9000).toBeGreaterThan(10_000_000);
  });

  it("draws again rather than hand out a number the filter refuses", () => {
    // First draw: adjective 0, noun 0, number 1000 + 488 = 1488 (a hate number). Second: 1000 + 1 = 1001.
    const draws = [0, 0, 488, 0, 0, 1];
    const name = randomPlayerName(() => draws.shift()!);
    expect(name).toBe(`${ADJECTIVES[0]} ${NOUNS[0]} 1001`);
  });

  it("produces varied, well-formed names from the secure source", () => {
    const names = Array.from({ length: 500 }, () => randomPlayerName());
    for (const n of names) expect(n).toMatch(PLAYER_NAME_RE);
    expect(new Set(names).size).toBeGreaterThan(490);
  });

  it("picks indexes in range and rejects bad bounds", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = secureIndex(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
      seen.add(v);
    }
    expect(seen.size).toBe(7);
    expect(secureIndex(1)).toBe(0);
    expect(() => secureIndex(0)).toThrow(RangeError);
    expect(() => secureIndex(2.5)).toThrow(RangeError);
  });
});
