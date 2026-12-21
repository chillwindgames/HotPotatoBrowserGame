import { describe, expect, it } from "vitest";
import { addDays, gameDate, isIsoDate, msUntilNextDay, puzzleNumber } from "../../src/shared/dates.ts";
import {
  BASE_POINTS,
  FUSE_MS,
  FUSE_TIERS,
  fuseMs,
  LATENCY_ALLOWANCE_MS,
  MAX_SCORE,
  MAX_SPEED_BONUS,
  PERFECT_DAY_BONUS,
  roundPoints,
  speedBand,
  speedBonus,
} from "../../src/shared/rules.ts";

describe("fuse length", () => {
  it("gets shorter after rounds 3, 6 and 8", () => {
    const byRound = Array.from({ length: 10 }, (_, i) => fuseMs(i + 1));
    expect(byRound).toEqual([15_000, 15_000, 15_000, 12_000, 12_000, 12_000, 10_000, 10_000, 8_000, 8_000]);
    expect(FUSE_MS).toBe(15_000);
  });

  it("never gets longer from one round to the next", () => {
    for (let r = 2; r <= 10; r++) expect(fuseMs(r)).toBeLessThanOrEqual(fuseMs(r - 1));
    for (let i = 1; i < FUSE_TIERS.length; i++) expect(FUSE_TIERS[i]!.fromRound).toBeGreaterThan(FUSE_TIERS[i - 1]!.fromRound);
  });

  it("rejects rounds outside 1..10", () => {
    expect(() => fuseMs(0)).toThrow(RangeError);
    expect(() => fuseMs(11)).toThrow(RangeError);
    expect(() => fuseMs(2.5)).toThrow(RangeError);
  });
});

describe("scoring", () => {
  it("gives the full speed bonus within the latency allowance", () => {
    expect(speedBonus(0)).toBe(MAX_SPEED_BONUS);
    expect(speedBonus(LATENCY_ALLOWANCE_MS)).toBe(MAX_SPEED_BONUS);
  });

  it("scales the bonus with time left and never goes negative", () => {
    expect(speedBonus(FUSE_MS / 2 + LATENCY_ALLOWANCE_MS)).toBe(50);
    expect(speedBonus(FUSE_MS + LATENCY_ALLOWANCE_MS)).toBe(0);
    expect(speedBonus(FUSE_MS * 3)).toBe(0);
    expect(speedBonus(-500)).toBe(MAX_SPEED_BONUS);
  });

  it("multiplies by the round number", () => {
    expect(roundPoints(1, 0)).toBe(BASE_POINTS + MAX_SPEED_BONUS);
    expect(roundPoints(10, 0)).toBe((BASE_POINTS + MAX_SPEED_BONUS) * 10);
    expect(roundPoints(6, FUSE_MS * 2)).toBe(BASE_POINTS * 6);
  });

  it("measures the speed bonus against that round's own fuse", () => {
    // Half of round 9's 8 s fuse is a 50-point bonus, not the 73 it would be on a 15 s fuse.
    expect(roundPoints(9, 4_000 + LATENCY_ALLOWANCE_MS)).toBe((BASE_POINTS + 50) * 9);
    expect(roundPoints(4, 6_000 + LATENCY_ALLOWANCE_MS)).toBe((BASE_POINTS + 50) * 4);
    // Round 9's fuse is out after 8 s: no bonus left.
    expect(roundPoints(9, 8_000 + LATENCY_ALLOWANCE_MS)).toBe(BASE_POINTS * 9);
  });

  it("rejects rounds outside 1..10", () => {
    expect(() => roundPoints(0, 0)).toThrow(RangeError);
    expect(() => roundPoints(11, 0)).toThrow(RangeError);
    expect(() => roundPoints(1.5, 0)).toThrow(RangeError);
  });

  it("knows the best possible day", () => {
    expect(MAX_SCORE).toBe(200 * 55 + PERFECT_DAY_BONUS);
  });

  it("puts answers into speed bands for the share card", () => {
    expect(speedBand(1000)).toBe("fast");
    expect(speedBand(FUSE_MS / 2)).toBe("steady");
    expect(speedBand(FUSE_MS - 1000)).toBe("close");
    // Bands follow the round's own fuse too: 6 s of an 8 s fuse is close, of a 15 s fuse steady.
    expect(speedBand(6_000, fuseMs(9))).toBe("close");
    expect(speedBand(6_000, fuseMs(1))).toBe("steady");
  });
});

describe("dates", () => {
  it("uses UTC days", () => {
    expect(gameDate(Date.parse("2026-12-21T23:59:59Z"))).toBe("2026-12-21");
    expect(gameDate(Date.parse("2026-12-22T00:00:00Z"))).toBe("2026-12-22");
  });

  it("numbers puzzles from the epoch", () => {
    expect(puzzleNumber("2026-12-21")).toBe(1);
    expect(puzzleNumber("2027-01-01")).toBe(12);
    expect(puzzleNumber("2027-12-21")).toBe(366);
  });

  it("adds days across months, years and DST changes", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-28", 1)).toBe("2027-03-29");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
  });

  it("validates ISO dates strictly", () => {
    expect(isIsoDate("2026-12-21")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-1-01")).toBe(false);
    expect(isIsoDate("yesterday")).toBe(false);
  });

  it("counts down to midnight UTC", () => {
    expect(msUntilNextDay(Date.parse("2026-12-21T23:00:00Z"))).toBe(3_600_000);
  });
});
