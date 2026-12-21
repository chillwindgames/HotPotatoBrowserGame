/**
 * Game rules shared by the server (which is authoritative) and the client
 * (which only uses them to animate). Changing a value here changes both.
 */
export const ROUNDS = 10;

/**
 * Fuse length per round, in milliseconds. The fuse gets shorter after rounds
 * 3, 6 and 8: 15 s for rounds 1-3, 12 s for 4-6, 10 s for 7-8 and 8 s for 9-10.
 */
export const FUSE_TIERS: readonly { fromRound: number; ms: number }[] = [
  { fromRound: 1, ms: 15_000 },
  { fromRound: 4, ms: 12_000 },
  { fromRound: 7, ms: 10_000 },
  { fromRound: 9, ms: 8_000 },
];

/** The longest fuse (round 1). */
export const FUSE_MS = FUSE_TIERS[0]!.ms;

/** Fuse length for `round` (1-based), in milliseconds. */
export function fuseMs(round: number): number {
  if (!Number.isInteger(round) || round < 1 || round > ROUNDS) {
    throw new RangeError(`round must be 1..${ROUNDS}`);
  }
  let ms = FUSE_MS;
  for (const tier of FUSE_TIERS) if (round >= tier.fromRound) ms = tier.ms;
  return ms;
}

/**
 * Extra time the server accepts after the fuse runs out, to cover the trip
 * from the phone to the server. The client stops accepting input when the round's fuse ends.
 */
export const NETWORK_GRACE_MS = 1_500;

/** Network delay the speed bonus forgives, so a slow connection is not punished for small delays. */
export const LATENCY_ALLOWANCE_MS = 250;

/** Pause before round 1 starts, so the player can read "Round 1". */
export const FIRST_ROUND_DELAY_MS = 2_000;

/** Pause between a correct answer and the next round's fuse lighting (the toss animation). */
export const BETWEEN_ROUNDS_MS = 1_800;

export const BASE_POINTS = 100;
export const MAX_SPEED_BONUS = 100;
export const PERFECT_DAY_BONUS = 500;

/** The most answers one player may submit in a single round. Bounds answer scraping. */
export const MAX_ATTEMPTS_PER_ROUND = 25;

/** The longest answer the server will look at, in characters. */
export const MAX_ANSWER_LENGTH = 60;

/** Puzzle #1 is this date (UTC). */
export const EPOCH_DATE = "2026-12-21";

/** Speed bands for the share card, by share of the fuse left when answered. */
export type SpeedBand = "fast" | "steady" | "close";

/** Speed bonus for answering after `elapsedMs` of a `fuse`-long fuse: a share of MAX_SPEED_BONUS. */
export function speedBonus(elapsedMs: number, fuse: number = FUSE_MS): number {
  const effective = Math.max(0, elapsedMs - LATENCY_ALLOWANCE_MS);
  const left = Math.min(1, Math.max(0, (fuse - effective) / fuse));
  return Math.round(MAX_SPEED_BONUS * left);
}

/** Points for clearing `round` (1-based) after `elapsedMs` of fuse. */
export function roundPoints(round: number, elapsedMs: number): number {
  if (!Number.isInteger(round) || round < 1 || round > ROUNDS) {
    throw new RangeError(`round must be 1..${ROUNDS}`);
  }
  return (BASE_POINTS + speedBonus(elapsedMs, fuseMs(round))) * round;
}

export function speedBand(elapsedMs: number, fuse: number = FUSE_MS): SpeedBand {
  const left = (fuse - elapsedMs) / fuse;
  if (left >= 2 / 3) return "fast";
  if (left >= 1 / 3) return "steady";
  return "close";
}

/** The highest score possible in one day. */
export const MAX_SCORE =
  Array.from({ length: ROUNDS }, (_, i) => (BASE_POINTS + MAX_SPEED_BONUS) * (i + 1)).reduce(
    (a, b) => a + b,
    0,
  ) + PERFECT_DAY_BONUS;
