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

/** Pause before round 1 starts, so the player can read "Round 1". */
export const FIRST_ROUND_DELAY_MS = 2_000;

/** Pause between a correct answer and the next round's fuse lighting (the toss animation). */
export const BETWEEN_ROUNDS_MS = 1_800;

/** How a day is scored: (base + speed bonus) x round number, plus a bonus for clearing every round. */
export interface Scoring {
  /** Points for clearing a round, before multiplying by the round number. */
  base: number;
  /** The most the speed bonus adds to `base`, before multiplying by the round number. */
  maxSpeed: number;
  /** Time at the start of each fuse that costs no speed bonus. */
  freeMs: number;
  /** true: the bonus reaches zero exactly when the fuse burns out. false: `freeMs` later (launch behaviour). */
  zeroAtFuseEnd: boolean;
  /** A confirmed near miss is timed from when it was typed, not from the confirmation. */
  nearMissKeepsTime: boolean;
  perfectBonus: number;
}

/** Launch scoring. Still used for puzzles before SCORING_V2_FROM. */
export const SCORING_V1: Scoring = {
  base: 100,
  maxSpeed: 100,
  freeMs: 250,
  zeroAtFuseEnd: false,
  nearMissKeepsTime: false,
  perfectBonus: 500,
};

/**
 * Survival first. The speed bonus is at most 20% of the base, which is small enough
 * that clearing one more round always beats any amount of speed (see rules.test.ts).
 * A flawless day is exactly 15,000 points.
 */
export const SCORING_V2: Scoring = {
  base: 200,
  maxSpeed: 40,
  freeMs: 2_000,
  zeroAtFuseEnd: true,
  nearMissKeepsTime: true,
  perfectBonus: 1_800,
};

/**
 * First puzzle date (UTC) scored with SCORING_V2. Scoring depends only on a run's
 * puzzle date, never on when the code was deployed, so everyone on one day's
 * leaderboard is scored the same way. Any later scoring change needs a new version
 * and a future date here.
 */
export const SCORING_V2_FROM = "2026-12-23";

export function scoringFor(date: string): Scoring {
  return date >= SCORING_V2_FROM ? SCORING_V2 : SCORING_V1;
}

/** The most answers one player may submit in a single round. Bounds answer scraping. */
export const MAX_ATTEMPTS_PER_ROUND = 25;

/** The longest answer the server will look at, in characters. */
export const MAX_ANSWER_LENGTH = 60;

/** Puzzle #1 is this date (UTC). */
export const EPOCH_DATE = "2026-12-21";

/** Speed bands for the share card, by share of the fuse left when answered. */
export type SpeedBand = "fast" | "steady" | "close";

/** Share of the speed bonus left after `elapsedMs` of a `fuse`-long fuse, 0..1. */
function speedShare(scoring: Scoring, elapsedMs: number, fuse: number): number {
  const span = scoring.zeroAtFuseEnd ? fuse - scoring.freeMs : fuse;
  const used = Math.max(0, elapsedMs - scoring.freeMs);
  return Math.min(1, Math.max(0, (span - used) / span));
}

function checkRound(round: number): void {
  if (!Number.isInteger(round) || round < 1 || round > ROUNDS) {
    throw new RangeError(`round must be 1..${ROUNDS}`);
  }
}

/** Points for clearing `round` (1-based), without the speed bonus. */
export function basePoints(scoring: Scoring, round: number): number {
  checkRound(round);
  return scoring.base * round;
}

/** Speed bonus points for clearing `round` after `elapsedMs` of its fuse. */
export function speedPoints(scoring: Scoring, round: number, elapsedMs: number): number {
  checkRound(round);
  const bonus = scoring.maxSpeed * speedShare(scoring, elapsedMs, fuseMs(round));
  // Launch scoring rounded before multiplying; rounding last gives finer steps and fewer ties.
  return scoring === SCORING_V1 ? Math.round(bonus) * round : Math.round(bonus * round);
}

/** All points for clearing `round` after `elapsedMs` of its fuse. */
export function roundPoints(scoring: Scoring, round: number, elapsedMs: number): number {
  return basePoints(scoring, round) + speedPoints(scoring, round, elapsedMs);
}

/** Where a run's points came from. The three parts add up to its score. */
export interface ScoreParts {
  rounds: number;
  speed: number;
  perfect: number;
}

export function scoreParts(
  scoring: Scoring,
  cleared: readonly { round: number; points: number }[],
  perfect: boolean,
): ScoreParts {
  let rounds = 0;
  let speed = 0;
  for (const c of cleared) {
    const base = basePoints(scoring, c.round);
    rounds += base;
    speed += c.points - base;
  }
  return { rounds, speed, perfect: perfect ? scoring.perfectBonus : 0 };
}

export function speedBand(elapsedMs: number, fuse: number = FUSE_MS): SpeedBand {
  const left = (fuse - elapsedMs) / fuse;
  if (left >= 2 / 3) return "fast";
  if (left >= 1 / 3) return "steady";
  return "close";
}

/** The highest score possible in one day. */
export function maxScore(scoring: Scoring): number {
  let total = scoring.perfectBonus;
  for (let r = 1; r <= ROUNDS; r++) total += (scoring.base + scoring.maxSpeed) * r;
  return total;
}
