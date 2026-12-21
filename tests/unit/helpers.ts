import { compileLadder } from "../../src/server/content.ts";
import { sampleLadderData } from "../../src/server/config.ts";

export const T0 = Date.parse("2026-12-21T12:00:00Z");
export const DATE = "2026-12-21";
/**
 * The sample ladder lists its answers in each rule as a hint for developers.
 * Tests replace the rules so they can check that answers never leak.
 */
export const rawLadder = {
  ...sampleLadderData(),
  date: DATE,
  categories: sampleLadderData().categories.map((c) => ({ ...c, rule: `Edge-case rule for round ${c.round}.` })),
};
export const ladder = compileLadder(rawLadder);

/** One correct answer per sample round, in order. */
export const ANSWERS = [
  "Zorbleberry",
  "Vroomster",
  "Glimmerholt",
  "Socks in Space",
  "Fluffium",
  "Mabel Unbound",
  "Tink",
  "Norbia",
  "Golden Flipper",
  "Bartholomew III",
];
