/**
 * Random player names (README section 10). Players cannot choose a name: each
 * new player gets one like "Crispy Tater 4821" when their first run starts.
 * The words are hand-picked to be friendly in every context, and every name is
 * also passed through the display-name filter, so a careless edit to these
 * lists cannot produce something offensive.
 *
 * Adjectives are at most 8 letters and nouns at most 6, so with a space, a
 * second space and 4 digits a name is never longer than NAME_MAX (20).
 */
import { cleanDisplayName } from "./names.ts";

export const ADJECTIVES = [
  "Baked", "Bouncy", "Brave", "Bubbly", "Buttery", "Chunky", "Cosy", "Crispy",
  "Crunchy", "Dapper", "Fluffy", "Frosty", "Golden", "Hearty", "Herby", "Jolly",
  "Lucky", "Mashed", "Mellow", "Nimble", "Peppery", "Plucky", "Roasted", "Rustic",
  "Salty", "Savory", "Silky", "Smoky", "Snappy", "Speedy", "Steamy", "Sunny",
  "Swift", "Tangy", "Toasty", "Witty", "Zesty", "Breezy", "Curly", "Gentle",
] as const;

export const NOUNS = [
  "Spud", "Tater", "Potato", "Chip", "Wedge", "Rosti", "Hash", "Mash",
  "Latke", "Tuber", "Russet", "Yukon", "Sprout", "Ladle", "Whisk", "Spoon",
  "Kettle", "Crumb", "Chef", "Pickle", "Onion", "Leek", "Radish", "Turnip",
  "Carrot", "Pepper", "Bean", "Herb", "Basil", "Dill", "Thyme", "Sage",
  "Chive", "Fennel", "Garlic", "Muffin",
] as const;

/** 1000 to 9999: always four digits, so names line up on the board. */
const NUMBER_MIN = 1000;
const NUMBER_SPAN = 9000;

/** A uniformly random integer in [0, n), from the platform's secure random source. */
export function secureIndex(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) throw new RangeError("n must be 1..2^32");
  // Reject values from the incomplete last block so every result is equally likely.
  const limit = 2 ** 32 - (2 ** 32 % n);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return buf[0]! % n;
  }
}

/** Matches exactly the names this module can make. */
export const PLAYER_NAME_RE = /^[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d{3}$/;

/** A new random player name. `pick(n)` returns an index in [0, n); tests can pass their own. */
export function randomPlayerName(pick: (n: number) => number = secureIndex): string {
  for (;;) {
    const name = `${ADJECTIVES[pick(ADJECTIVES.length)]} ${NOUNS[pick(NOUNS.length)]} ${NUMBER_MIN + pick(NUMBER_SPAN)}`;
    // Belt and braces: never hand out a name the display filter would hide (for example a hate number).
    if (cleanDisplayName(name).ok) return name;
  }
}
