import { describe, expect, it } from "vitest";
import { newRun, settle, type RunRecord } from "../../src/server/game.ts";
import {
  canPractise,
  newPractice,
  openPractice,
  practiceAnswer,
  practiceConfirm,
  practiceTimeout,
  resumePractice,
  sealPractice,
  toPracticeView,
} from "../../src/server/practice.ts";
import { BETWEEN_ROUNDS_MS, FIRST_ROUND_DELAY_MS, fuseMs, MAX_ATTEMPTS_PER_ROUND, NETWORK_GRACE_MS, ROUNDS } from "../../src/shared/rules.ts";
import { ANSWERS, DATE, ladder, T0 } from "./helpers.ts";

function explodedOn(round: number): RunRecord {
  const run = newRun({ id: "r", playerId: "p", date: DATE, shareCode: "abcdefgh", now: T0 });
  run.currentRound = round;
  settle(run, T0 + 60_000);
  return run;
}

const sign = async (s: string) => `sig${s.length}${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`;
const equal = async (a: string, b: string) => a === b;

describe("practice", () => {
  it("is open only to exploded runs with rounds left", () => {
    expect(canPractise(null)).toBe(false);
    expect(canPractise(newRun({ id: "r", playerId: "p", date: DATE, shareCode: "abcdefgh", now: T0 }))).toBe(false);
    expect(canPractise({ ...explodedOn(10), status: "perfect" })).toBe(false);
    expect(canPractise(explodedOn(10))).toBe(false);
    expect(canPractise(explodedOn(9))).toBe(true);
    expect(canPractise(explodedOn(1))).toBe(true);
  });

  it("starts after the round the run ended on, with that round's own fuse", () => {
    const view = toPracticeView(newPractice(explodedOn(3), T0), ladder, "t", T0);
    expect(view.current).toMatchObject({ round: 4, startsAt: T0 + FIRST_ROUND_DELAY_MS, deadline: T0 + FIRST_ROUND_DELAY_MS + fuseMs(4) });
    expect(view.reveal).toBeNull();
  });

  it("goes on to the end through right answers and misses, then reveals every practice round", () => {
    const p = newPractice(explodedOn(7), T0);
    expect(practiceAnswer(p, ladder, 8, ANSWERS[7]!, p.startsAt + 1000).outcome).toBe("correct");
    expect(practiceTimeout(p, 9, p.startsAt + fuseMs(9)).outcome).toBe("too_late");
    expect(toPracticeView(p, ladder, "t", T0)).toMatchObject({ current: { round: 10 }, reveal: null });
    expect(practiceTimeout(p, 10, p.startsAt + fuseMs(10)).outcome).toBe("too_late");
    const view = toPracticeView(p, ladder, "t", T0);
    expect(view.current).toBeNull();
    expect(view.rounds).toEqual([
      { round: 8, answer: ANSWERS[7] },
      { round: 9, answer: null },
      { round: 10, answer: null },
    ]);
    expect(view.reveal!.map((r) => [r.round, r.title, r.yourAnswer])).toEqual([
      [8, ladder.categories[7]!.title, ANSWERS[7]],
      [9, ladder.categories[8]!.title, null],
      [10, ladder.categories[9]!.title, null],
    ]);
    for (const act of [
      () => practiceAnswer(p, ladder, 10, ANSWERS[9]!, T0 + 1e6),
      () => practiceTimeout(p, 10, T0 + 1e6),
      () => practiceConfirm(p, 10, true, T0 + 1e6),
    ]) expect(act().outcome).toBe("not_active");
    expect(p.played).toHaveLength(3);
  });

  it("treats an answer after the fuse and its grace as a miss, and accepts one inside it", () => {
    const p = newPractice(explodedOn(1), T0);
    const end = p.startsAt + fuseMs(2) + NETWORK_GRACE_MS;
    expect(practiceAnswer(structuredClone(p), ladder, 2, ANSWERS[1]!, end).outcome).toBe("correct");
    expect(practiceAnswer(p, ladder, 2, ANSWERS[1]!, end + 1).outcome).toBe("too_late");
    expect(p).toMatchObject({ played: [null], attempts: 0, startsAt: end + 1 + BETWEEN_ROUNDS_MS });
  });

  it("does not take an early timeout report, or anything before the fuse lights", () => {
    const p = newPractice(explodedOn(1), T0);
    expect(practiceTimeout(p, 2, p.startsAt + 1000).outcome).toBe("not_active");
    expect(() => practiceAnswer(p, ladder, 2, "x", T0)).toThrow();
    expect(p.played).toEqual([]);
  });

  it("confirms and rejects a near miss", () => {
    const p = newPractice(explodedOn(1), T0);
    const at = p.startsAt + 500;
    expect(practiceAnswer(p, ladder, 2, "Vroomstr", at)).toEqual({ outcome: "near_miss", suggestion: "Vroomster" });
    expect(toPracticeView(p, ladder, "t", at).pending).toEqual({ suggestion: "Vroomster" });
    expect(practiceConfirm(p, 2, false, at).outcome).toBe("wrong");
    expect(practiceConfirm(p, 2, true, at).outcome).toBe("wrong");
    practiceAnswer(p, ladder, 2, "Vroomstr", at);
    expect(practiceConfirm(p, 2, true, at).outcome).toBe("correct");
    expect(toPracticeView(p, ladder, "t", at).rounds).toEqual([{ round: 2, answer: "Vroomster" }]);
  });

  it("limits the guesses in a round", () => {
    const p = newPractice(explodedOn(1), T0);
    for (let i = 0; i < MAX_ATTEMPTS_PER_ROUND; i++) practiceAnswer(p, ladder, 2, `no ${i}`, p.startsAt);
    expect(practiceAnswer(p, ladder, 2, ANSWERS[1]!, p.startsAt).outcome).toBe("wrong");
  });

  it("gives the current round a fresh fuse when it is picked up again", () => {
    const p = newPractice(explodedOn(4), T0);
    practiceAnswer(p, ladder, 5, ANSWERS[4]!, p.startsAt);
    resumePractice(p, T0 + 3_600_000);
    const view = toPracticeView(p, ladder, "t", T0 + 3_600_000);
    expect(view.current).toMatchObject({ round: 6, startsAt: T0 + 3_600_000 + FIRST_ROUND_DELAY_MS });
    expect(view.rounds).toHaveLength(1);
  });

  it("keeps the token intact, tied to one player, and small", async () => {
    const p = newPractice(explodedOn(1), T0);
    for (let r = 2; r <= ROUNDS; r++) practiceAnswer(p, ladder, r, ANSWERS[r - 1]!, p.startsAt);
    const token = await sealPractice(p, "me", sign);
    expect(token.length).toBeLessThan(400);
    expect(await openPractice(token, "me", sign, equal)).toEqual(p);
    expect(await openPractice(token, "you", sign, equal)).toBeNull();
    const [payload, signature] = token.split(".");
    const edited = Buffer.from(JSON.stringify({ ...p, first: 9 })).toString("base64url");
    for (const bad of [`${edited}.${signature}`, payload!, `${payload}.`, `.${signature}`, `${token}.x`, "", "junk"]) {
      expect(await openPractice(bad, "me", sign, equal), bad).toBeNull();
    }
    // Signed, but not a practice state (say, from an older version of the game).
    const old = Buffer.from('{"v":0}').toString("base64url");
    expect(await openPractice(`${old}.${await sign(`practice|me|${old}`)}`, "me", sign, equal)).toBeNull();
  });
});
