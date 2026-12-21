import { describe, expect, it } from "vitest";
import { shareText } from "../../src/shared/share.ts";
import { newRun, settle, submitAnswer, toRunView } from "../../src/server/game.ts";
import { ANSWERS, DATE, ladder, T0 } from "./helpers.ts";
import { FUSE_MS } from "../../src/shared/rules.ts";

const extras = { rank: null, streak: { current: 1, best: 1, perfectDays: 0 } };

function finishedRun(rounds: number, delays: number[]) {
  const run = newRun({ id: "r", playerId: "p", date: DATE, shareCode: "abcdefghjk", now: T0 });
  for (let r = 1; r <= rounds; r++) submitAnswer(run, ladder, r, ANSWERS[r - 1]!, run.roundStartedAt + delays[r - 1]!);
  settle(run, run.roundStartedAt + 60_000);
  return toRunView(run, ladder, T0, extras);
}

describe("share card", () => {
  it("shows potatoes, the explosion round, speed colours, score and a challenge link", () => {
    const view = finishedRun(3, [1000, 7000, FUSE_MS - 500]);
    const text = shareText(view, "https://hotpotato.example");
    expect(text).toBe(
      [
        "Hot Potato #1",
        "🥔🥔🥔💥 Round 4",
        `🟢🟡🟠 ${view.score.toLocaleString("en-US")} pts`,
        "Beat me: https://hotpotato.example/?c=abcdefghjk",
      ].join("\n"),
    );
  });

  it("celebrates a perfect day", () => {
    const view = finishedRun(10, Array(10).fill(1000));
    const text = shareText(view, "https://x.test");
    expect(text).toContain("🥔".repeat(10) + "🧊 Perfect day! All 10 rounds");
  });

  it("handles exploding on round 1", () => {
    const view = finishedRun(0, []);
    expect(shareText(view, "https://x.test").split("\n").slice(1, 3)).toEqual(["💥 Round 1", "0 pts"]);
  });

  it("never contains categories or answers", () => {
    const view = finishedRun(5, Array(5).fill(2000));
    const text = shareText(view, "https://x.test");
    for (const c of ladder.categories) {
      expect(text).not.toContain(c.title);
      for (const a of c.answers) expect(text).not.toContain(a.canonical);
    }
  });
});
