/**
 * Game rules shared by the server (which is authoritative) and the client
 * (which only uses them to animate). Changing a value here changes both.
 */
export const ROUNDS = 10;

/** Fuse length for every round, in milliseconds. */
export const FUSE_MS = 15_000;

/**
 * Extra time the server accepts after the fuse runs out, to cover the trip
 * from the phone to the server. The client stops accepting input at FUSE_MS.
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

export function speedBonus(elapsedMs: number): number {
  const effective = Math.max(0, elapsedMs - LATENCY_ALLOWANCE_MS);
  const left = Math.min(1, Math.max(0, (FUSE_MS - effective) / FUSE_MS));
  return Math.round(MAX_SPEED_BONUS * left);
}

/** Points for clearing `round` (1-based) after `elapsedMs` of fuse. */
export function roundPoints(round: number, elapsedMs: number): number {
  if (!Number.isInteger(round) || round < 1 || round > ROUNDS) {
    throw new RangeError(`round must be 1..${ROUNDS}`);
  }
  return (BASE_POINTS + speedBonus(elapsedMs)) * round;
}

export function speedBand(elapsedMs: number): SpeedBand {
  const left = (FUSE_MS - elapsedMs) / FUSE_MS;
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
