import { describe, expect, it } from "vitest";
import {
  buildReveal,
  confirmSuggestion,
  currentStreak,
  newRun,
  reportTimeout,
  RoundNotStartedError,
  sampleAnswers,
  settle,
  submitAnswer,
  toRunView,
  type RunRecord,
} from "../../src/server/game.ts";
import {
  BETWEEN_ROUNDS_MS,
  FIRST_ROUND_DELAY_MS,
  FUSE_MS,
  fuseMs,
  MAX_ATTEMPTS_PER_ROUND,
  NETWORK_GRACE_MS,
  roundPoints,
  SCORING_V1,
  SCORING_V2,
  SCORING_V2_FROM,
} from "../../src/shared/rules.ts";
import { ANSWERS, DATE, ladder, T0 } from "./helpers.ts";

function fresh(): RunRecord {
  return newRun({ id: "run-1", playerId: "p-1", date: DATE, shareCode: "abcdefghjk", now: T0 });
}

/** Clears rounds 1..n, answering `delay` ms after each fuse lights. Returns the time after the last answer. */
function clear(run: RunRecord, n: number, delay = 2000): number {
  let now = run.roundStartedAt;
  for (let r = 1; r <= n; r++) {
    now = run.roundStartedAt + delay;
    expect(submitAnswer(run, ladder, r, ANSWERS[r - 1]!, now).outcome).toBe("correct");
  }
  return now;
}

describe("a run", () => {
  it("lights the first fuse after a short delay", () => {
    const run = fresh();
    expect(run.status).toBe("active");
    expect(run.currentRound).toBe(1);
    expect(run.roundStartedAt).toBe(T0 + FIRST_ROUND_DELAY_MS);
  });

  it("refuses answers before the fuse lights", () => {
    const run = fresh();
    expect(() => submitAnswer(run, ladder, 1, "Zorbleberry", T0)).toThrow(RoundNotStartedError);
  });

  it("scores a correct answer by server time and moves on", () => {
    const run = fresh();
    const at = run.roundStartedAt + 3000;
    const out = submitAnswer(run, ladder, 1, "zorble berries", at);
    expect(out).toEqual({ outcome: "correct", points: roundPoints(SCORING_V1, 1, 3000) });
    expect(run.currentRound).toBe(2);
    expect(run.roundStartedAt).toBe(at + BETWEEN_ROUNDS_MS);
    expect(run.rounds[0]).toMatchObject({ round: 1, answer: "Zorbleberry", elapsedMs: 3000 });
    expect(run.score).toBe(roundPoints(SCORING_V1, 1, 3000));
  });

  it("lets the player retry after a wrong answer while the fuse burns", () => {
    const run = fresh();
    const start = run.roundStartedAt;
    expect(submitAnswer(run, ladder, 1, "banana", start + 1000).outcome).toBe("wrong");
    expect(submitAnswer(run, ladder, 1, "Plimmet", start + 2000).outcome).toBe("correct");
  });

  it("asks to confirm a near miss and scores at confirmation time", () => {
    const run = fresh();
    const start = run.roundStartedAt;
    expect(submitAnswer(run, ladder, 1, "plimet", start + 1000)).toEqual({ outcome: "near_miss", suggestion: "Plimmet" });
    expect(run.pending).toEqual({ round: 1, canonical: "Plimmet", at: start + 1000 });
    const out = confirmSuggestion(run, 1, true, start + 4000);
    expect(out).toEqual({ outcome: "correct", points: roundPoints(SCORING_V1, 1, 4000) });
    expect(run.rounds[0]!.answer).toBe("Plimmet");
  });

  describe("on a day with survival-first scoring", () => {
    const freshV2 = () => newRun({ id: "run-2", playerId: "p-1", date: SCORING_V2_FROM, shareCode: "abcdefghjk", now: T0 });

    it("times a confirmed near miss from when it was typed", () => {
      const run = freshV2();
      const start = run.roundStartedAt;
      submitAnswer(run, ladder, 1, "plimet", start + 5000);
      const out = confirmSuggestion(run, 1, true, start + 9000);
      expect(out).toEqual({ outcome: "correct", points: roundPoints(SCORING_V2, 1, 5000) });
      expect(run.rounds[0]!.elapsedMs).toBe(5000);
      // The next fuse still waits for the confirmation, not for the typing.
      expect(run.roundStartedAt).toBe(start + 9000 + BETWEEN_ROUNDS_MS);
    });

    it("does not let a pending near miss outlive the fuse", () => {
      const run = freshV2();
      submitAnswer(run, ladder, 1, "plimet", run.roundStartedAt + 5000);
      const late = run.roundStartedAt + FUSE_MS + NETWORK_GRACE_MS + 1;
      expect(confirmSuggestion(run, 1, true, late).outcome).toBe("too_late");
      expect(run.score).toBe(0);
    });

    it("confirms a near miss saved without a typing time (a row from older code)", () => {
      const run = freshV2();
      run.pending = { round: 1, canonical: "Plimmet" };
      const out = confirmSuggestion(run, 1, true, run.roundStartedAt + 6000);
      expect(out.points).toBe(roundPoints(SCORING_V2, 1, 6000));
    });

    it("gives 15,000 points for a flawless day", () => {
      const run = freshV2();
      clear(run, 10, 1900);
      expect(run.status).toBe("perfect");
      expect(run.score).toBe(15_000);
    });
  });

  it("clears the suggestion when the player says no or types something else", () => {
    const run = fresh();
    const start = run.roundStartedAt;
    submitAnswer(run, ladder, 1, "plimet", start + 1000);
    expect(confirmSuggestion(run, 1, false, start + 1500).outcome).toBe("wrong");
    expect(run.pending).toBeNull();
    submitAnswer(run, ladder, 1, "plimet", start + 2000);
    submitAnswer(run, ladder, 1, "banana", start + 2500);
    expect(run.pending).toBeNull();
    expect(confirmSuggestion(run, 1, true, start + 3000).outcome).toBe("wrong");
  });

  it("explodes when the fuse plus network grace has passed", () => {
    const run = fresh();
    const late = run.roundStartedAt + FUSE_MS + NETWORK_GRACE_MS + 1;
    expect(submitAnswer(run, ladder, 1, "Zorbleberry", late).outcome).toBe("too_late");
    expect(run.status).toBe("exploded");
    expect(run.finishedAt).toBe(run.roundStartedAt + FUSE_MS);
    expect(submitAnswer(run, ladder, 1, "Zorbleberry", late + 1).outcome).toBe("not_active");
  });

  it("accepts an answer that arrives within the network grace", () => {
    const run = fresh();
    const at = run.roundStartedAt + FUSE_MS + NETWORK_GRACE_MS;
    const out = submitAnswer(run, ladder, 1, "Zorbleberry", at);
    expect(out.outcome).toBe("correct");
    expect(out.points).toBe(roundPoints(SCORING_V1, 1, FUSE_MS));
  });

  it("ignores answers for any round but the current one", () => {
    const run = fresh();
    expect(submitAnswer(run, ladder, 2, "Vroomster", run.roundStartedAt + 100).outcome).toBe("not_active");
    expect(run.attempts).toBe(0);
  });

  it("caps attempts per round", () => {
    const run = fresh();
    const start = run.roundStartedAt;
    for (let i = 0; i < MAX_ATTEMPTS_PER_ROUND; i++) submitAnswer(run, ladder, 1, `nope${i}`, start + 100);
    expect(run.attempts).toBe(MAX_ATTEMPTS_PER_ROUND);
    expect(submitAnswer(run, ladder, 1, "Zorbleberry", start + 200).outcome).toBe("wrong");
    expect(run.currentRound).toBe(1);
  });

  it("resets attempts for each round", () => {
    const run = fresh();
    submitAnswer(run, ladder, 1, "nope", run.roundStartedAt + 100);
    clear(run, 1);
    expect(run.attempts).toBe(0);
  });

  it("awards the perfect-day bonus after round 10", () => {
    const run = fresh();
    clear(run, 10, 3000);
    expect(run.status).toBe("perfect");
    expect(run.currentRound).toBe(10);
    const expected = Array.from({ length: 10 }, (_, i) => roundPoints(SCORING_V1, i + 1, 3000)).reduce((a, b) => a + b) + SCORING_V1.perfectBonus;
    expect(run.score).toBe(expected);
    expect(run.flagged).toBe(false);
  });

  it("flags runs that are impossibly fast", () => {
    const run = fresh();
    clear(run, 10, 100);
    expect(run.status).toBe("perfect");
    expect(run.flagged).toBe(true);
  });

  it("settles abandoned runs", () => {
    const run = fresh();
    expect(settle(run, run.roundStartedAt + FUSE_MS)).toBe(false);
    expect(settle(run, run.roundStartedAt + FUSE_MS + NETWORK_GRACE_MS + 1)).toBe(true);
    expect(run.status).toBe("exploded");
    expect(settle(run, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("only accepts a timeout report when the server clock agrees", () => {
    const run = fresh();
    expect(reportTimeout(run, 1, run.roundStartedAt + 5000)).toBe(false);
    expect(run.status).toBe("active");
    expect(reportTimeout(run, 2, run.roundStartedAt + FUSE_MS)).toBe(false);
    expect(reportTimeout(run, 1, run.roundStartedAt + FUSE_MS)).toBe(true);
    expect(run.status).toBe("exploded");
    expect(reportTimeout(run, 1, run.roundStartedAt + FUSE_MS)).toBe(false);
  });
});

describe("shorter fuses in later rounds", () => {
  it("tells the browser each round's own deadline", () => {
    const extras = { rank: null, streak: { current: 1, best: 1, perfectDays: 0 } };
    for (const [cleared, fuse] of [[3, 12_000], [6, 10_000], [8, 8_000]] as const) {
      const run = fresh();
      clear(run, cleared);
      const view = toRunView(run, ladder, run.roundStartedAt, extras);
      expect(view.current!.round).toBe(cleared + 1);
      expect(view.current!.deadline - view.current!.startsAt).toBe(fuse);
    }
  });

  it("explodes round 9 when its 8 s fuse is out, not after 15 s", () => {
    const run = fresh();
    clear(run, 8);
    expect(run.currentRound).toBe(9);
    const start = run.roundStartedAt;
    expect(settle(run, start + fuseMs(9) + NETWORK_GRACE_MS)).toBe(false);
    expect(settle(run, start + fuseMs(9) + NETWORK_GRACE_MS + 1)).toBe(true);
    expect(run.status).toBe("exploded");
    expect(run.finishedAt).toBe(start + fuseMs(9));
  });

  it("rejects an answer that arrives after round 7's 10 s fuse and grace", () => {
    const run = fresh();
    clear(run, 6);
    const late = run.roundStartedAt + fuseMs(7) + NETWORK_GRACE_MS + 1;
    expect(submitAnswer(run, ladder, 7, ANSWERS[6]!, late).outcome).toBe("too_late");
    expect(run.status).toBe("exploded");
  });

  it("accepts a timeout report only once round 4's 12 s fuse is out", () => {
    const run = fresh();
    clear(run, 3);
    const start = run.roundStartedAt;
    expect(reportTimeout(run, 4, start + 11_000)).toBe(false);
    expect(reportTimeout(run, 4, start + fuseMs(4))).toBe(true);
    expect(run.finishedAt).toBe(start + fuseMs(4));
  });
});

describe("what the browser sees", () => {
  const extras = { rank: null, streak: { current: 1, best: 1, perfectDays: 0 } };

  it("shows only the current round's category during play", () => {
    const run = fresh();
    clear(run, 2);
    const view = toRunView(run, ladder, run.roundStartedAt, extras);
    expect(view.current).toMatchObject({ round: 3, title: ladder.categories[2]!.title });
    expect(view.current!.deadline - view.current!.startsAt).toBe(FUSE_MS);
    expect(view.result).toBeNull();
    const text = JSON.stringify(view);
    // Answers for the current and future rounds never appear.
    for (const r of [3, 4, 5, 6, 7, 8, 9, 10]) {
      for (const a of ladder.categories[r - 1]!.answers) expect(text).not.toContain(a.canonical);
      if (r > 3) expect(text).not.toContain(ladder.categories[r - 1]!.title);
    }
  });

  it("does not echo the suggestion once the run is over", () => {
    const run = fresh();
    submitAnswer(run, ladder, 1, "plimet", run.roundStartedAt + 100);
    expect(toRunView(run, ladder, T0, extras).pending).toEqual({ suggestion: "Plimmet" });
    settle(run, run.roundStartedAt + 60_000);
    expect(toRunView(run, ladder, T0, extras).pending).toBeNull();
  });

  it("reveals a sample of answers for reached rounds only, after the run", () => {
    const run = fresh();
    clear(run, 3);
    settle(run, run.roundStartedAt + 60_000);
    const view = toRunView(run, ladder, T0, extras);
    expect(view.result!.reachedRound).toBe(4);
    expect(view.result!.reveal.map((r) => r.round)).toEqual([1, 2, 3, 4]);
    expect(view.result!.reveal[0]!.yourAnswer).toBe("Zorbleberry");
    expect(view.result!.reveal[0]!.samples).not.toContain("Zorbleberry");
    expect(view.result!.reveal[3]!.yourAnswer).toBeNull();
    const text = JSON.stringify(view);
    for (const r of [5, 6, 7, 8, 9, 10]) expect(text).not.toContain(ladder.categories[r - 1]!.title);
  });

  it("samples at most six answers, stably", () => {
    const all = Array.from({ length: 50 }, (_, i) => `a${i}`);
    const one = sampleAnswers(all, "a3", "seed");
    expect(one).toHaveLength(6);
    expect(one).not.toContain("a3");
    expect(sampleAnswers(all, "a3", "seed")).toEqual(one);
    expect(sampleAnswers(all, "a3", "other")).not.toEqual(one);
  });

  it("builds a full reveal for a perfect day", () => {
    const run = fresh();
    clear(run, 10);
    expect(buildReveal(run, ladder)).toHaveLength(10);
  });
});

describe("streaks", () => {
  const player = {
    id: "p",
    displayName: null,
    createdAt: 0,
    lastSeenDate: DATE,
    lastPlayedDate: "2026-12-20",
    streak: 4,
    bestStreak: 9,
    perfectDays: 0,
  };
  it("keeps a streak alive through yesterday and drops it after", () => {
    expect(currentStreak(player, "2026-12-21", "2026-12-20")).toBe(4);
    expect(currentStreak(player, "2026-12-22", "2026-12-21")).toBe(0);
    expect(currentStreak(null, "2026-12-21", "2026-12-20")).toBe(0);
  });
});
