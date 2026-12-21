import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compileLadder, validateLadder } from "../../src/server/content.ts";
import { sampleLadderData } from "../../src/server/config.ts";
import { matchAnswer } from "../../src/server/match.ts";

function ladder(overrides: (l: ReturnType<typeof sampleLadderData>) => void = () => {}) {
  const l = structuredClone(sampleLadderData());
  overrides(l);
  return l;
}

describe("ladder validation", () => {
  it("accepts the sample ladder", () => {
    expect(validateLadder(ladder()).ok).toBe(true);
  });

  it("requires exactly 10 rounds in order", () => {
    const short = validateLadder(ladder((l) => l.categories.pop()));
    expect(short.ok).toBe(false);
    const swapped = validateLadder(
      ladder((l) => {
        l.categories[0]!.round = 2;
        l.categories[1]!.round = 1;
      }),
    );
    expect(swapped.ok).toBe(false);
    if (!swapped.ok) expect(swapped.errors.join()).toMatch(/expected 1/);
  });

  it("requires difficulty to climb", () => {
    const r = validateLadder(ladder((l) => (l.categories[5]!.difficulty = 1)));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join()).toMatch(/difficulty/);
  });

  it("catches duplicate answers and alias clashes", () => {
    const dup = validateLadder(ladder((l) => l.categories[0]!.answers.push({ canonical: "Plimmet", aliases: [] })));
    expect(dup.ok).toBe(false);
    const clash = validateLadder(
      ladder((l) => l.categories[0]!.answers.push({ canonical: "Other", aliases: ["plimmets"] })),
    );
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.errors.join()).toMatch(/clashes/);
  });

  it("accepts rejects, defaults them to none and catches a reject that is also an answer", () => {
    const plain = validateLadder(ladder());
    expect(plain.ok && plain.ladder.categories.every((c) => c.rejects.length === 0)).toBe(true);
    const withRejects = validateLadder(ladder((l) => ((l.categories[0] as { rejects?: string[] }).rejects = ["Plimmit Pie"])));
    expect(withRejects.ok).toBe(true);
    const bad = validateLadder(ladder((l) => ((l.categories[0] as { rejects?: string[] }).rejects = ["plimmets"])));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.join()).toMatch(/round 1: reject "plimmets" is also accepted as Plimmet/);
    const tooLong = validateLadder(ladder((l) => ((l.categories[0] as { rejects?: string[] }).rejects = ["x".repeat(81)])));
    expect(tooLong.ok).toBe(false);
  });

  it("refuses a real ladder whose title or rule names one of its own answers", () => {
    const real = (tweak: (l: ReturnType<typeof sampleLadderData>) => void = () => {}) =>
      validateLadder(
        ladder((l) => {
          l.categories.forEach((c) => {
            c.title = `Test category ${c.round}`;
            c.rule = `Test rule ${c.round}.`;
          });
          tweak(l);
        }),
      );
    expect(real().ok).toBe(true);
    // Same normalisation as answers: case, plurals and the alias "Zorble berry" all count.
    const rule = real((l) => (l.categories[0]!.rule = "Short forms like PLIMMETS count."));
    expect(rule.ok).toBe(false);
    if (!rule.ok) expect(rule.errors).toEqual(['round 1: the rule gives away the answer "Plimmet"']);
    const title = real((l) => (l.categories[0]!.title = "Zorble berry pies"));
    expect(title.ok).toBe(false);
    if (!title.ok) expect(title.errors).toEqual(['round 1: the title gives away the answer "Zorble berry"']);
    // A longer word that only contains an answer is fine.
    expect(real((l) => (l.categories[0]!.rule = "Plimmetry is not a fruit.")).ok).toBe(true);
    // The fake sample ladder lists its answers in its rules on purpose.
    expect(validateLadder(ladder()).ok).toBe(true);
  });

  it("rejects bad dates, empty titles and control characters", () => {
    expect(validateLadder(ladder((l) => (l.date = "2026-13-01"))).ok).toBe(false);
    expect(validateLadder(ladder((l) => (l.categories[0]!.title = "  "))).ok).toBe(false);
    expect(validateLadder(ladder((l) => (l.categories[0]!.rule = "bad\u0007"))).ok).toBe(false);
  });

  it("rejects non-objects", () => {
    expect(validateLadder(null).ok).toBe(false);
    expect(validateLadder("ladder").ok).toBe(false);
  });
});

describe("sample ladder", () => {
  it("is clearly fake development content", () => {
    const raw = JSON.parse(readFileSync("content/sample/sample-ladder.json", "utf8"));
    expect(raw._comment).toMatch(/FAKE/);
    for (const c of sampleLadderData().categories) expect(c.title).toMatch(/^Sample \d+:/);
  });

  it("accepts every answer it lists in its rules", () => {
    const compiled = compileLadder(sampleLadderData());
    for (const c of compiled.categories) {
      for (const a of c.answers) expect(matchAnswer(c.compiled, a.canonical).kind).toBe("correct");
    }
  });
});
