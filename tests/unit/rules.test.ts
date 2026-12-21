import { describe, expect, it } from "vitest";
import { addDays, gameDate, isIsoDate, msUntilNextDay, puzzleNumber } from "../../src/shared/dates.ts";
import {
  basePoints,
  EPOCH_DATE,
  FUSE_MS,
  FUSE_TIERS,
  fuseMs,
  maxScore,
  ROUNDS,
  roundPoints,
  scoreParts,
  SCORING_V1,
  SCORING_V2,
  SCORING_V2_FROM,
  scoringFor,
  speedBand,
  speedPoints,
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

describe("scoring version", () => {
  it("depends on the puzzle date alone and switches at a day boundary", () => {
    expect(scoringFor(EPOCH_DATE)).toBe(SCORING_V1);
    expect(scoringFor(addDays(SCORING_V2_FROM, -1))).toBe(SCORING_V1);
    expect(scoringFor(SCORING_V2_FROM)).toBe(SCORING_V2);
    expect(scoringFor("2027-06-01")).toBe(SCORING_V2);
  });
});

describe("launch scoring", () => {
  // Literal values, so days already on the leaderboard can never be rescored by accident.
  it("keeps giving the points it gave at launch", () => {
    expect(roundPoints(SCORING_V1, 1, 0)).toBe(200);
    expect(roundPoints(SCORING_V1, 1, 250)).toBe(200);
    expect(roundPoints(SCORING_V1, 1, 7_750)).toBe(150);
    expect(roundPoints(SCORING_V1, 3, 1_234)).toBe(579);
    expect(roundPoints(SCORING_V1, 4, 6_250)).toBe(600);
    expect(roundPoints(SCORING_V1, 9, 4_250)).toBe(1_350);
    expect(roundPoints(SCORING_V1, 10, 8_000)).toBe(1_030);
    expect(roundPoints(SCORING_V1, 9, 60_000)).toBe(900);
    expect(maxScore(SCORING_V1)).toBe(11_500);
  });
});

describe("survival-first scoring", () => {
  const s = SCORING_V2;

  it("costs nothing to read the category first, then falls to zero as the fuse burns out", () => {
    for (let r = 1; r <= ROUNDS; r++) {
      const fuse = fuseMs(r);
      expect(speedPoints(s, r, 0)).toBe(40 * r);
      expect(speedPoints(s, r, s.freeMs)).toBe(40 * r);
      expect(speedPoints(s, r, (s.freeMs + fuse) / 2)).toBe(20 * r);
      expect(speedPoints(s, r, fuse)).toBe(0);
      expect(speedPoints(s, r, fuse * 3)).toBe(0);
      expect(roundPoints(s, r, fuse)).toBe(200 * r);
    }
    expect(speedPoints(s, 1, -500)).toBe(40);
  });

  it("never pays more for a slower answer", () => {
    for (let r = 1; r <= ROUNDS; r++) {
      for (let ms = 100; ms <= fuseMs(r); ms += 100) expect(roundPoints(s, r, ms)).toBeLessThanOrEqual(roundPoints(s, r, ms - 100));
    }
  });

  it("always puts a player who cleared more rounds ahead, however slow they were", () => {
    const total = (rounds: number, pace: (r: number) => number) => {
      let sum = rounds === ROUNDS ? s.perfectBonus : 0;
      for (let r = 1; r <= rounds; r++) sum += roundPoints(s, r, pace(r));
      return sum;
    };
    for (let n = 0; n < ROUNDS; n++) {
      expect(total(n + 1, fuseMs), `${n + 1} slow rounds against ${n} instant ones`).toBeGreaterThan(total(n, () => 0));
    }
  });

  it("makes a flawless day 15,000 points", () => {
    expect(maxScore(s)).toBe(15_000);
  });
});

describe("score helpers", () => {
  it("splits a score into rounds, speed and the perfect-day bonus", () => {
    const cleared = [1, 2, 3].map((round) => ({ round, points: roundPoints(SCORING_V2, round, 5000) }));
    const parts = scoreParts(SCORING_V2, cleared, false);
    expect(parts.rounds).toBe(1200);
    expect(parts.rounds + parts.speed).toBe(cleared.reduce((a, c) => a + c.points, 0));
    expect(parts.perfect).toBe(0);
    expect(scoreParts(SCORING_V1, [], true)).toEqual({ rounds: 0, speed: 0, perfect: 500 });
  });

  it("rejects rounds outside 1..10", () => {
    for (const r of [0, 11, 1.5]) {
      expect(() => roundPoints(SCORING_V2, r, 0)).toThrow(RangeError);
      expect(() => basePoints(SCORING_V2, r)).toThrow(RangeError);
      expect(() => speedPoints(SCORING_V2, r, 0)).toThrow(RangeError);
    }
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
