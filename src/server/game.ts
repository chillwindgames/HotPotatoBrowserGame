/**
 * The rules engine. Pure functions over a run record; the server clock is
 * passed in, so the engine is deterministic and easy to test.
 */
import {
  BETWEEN_ROUNDS_MS,
  FIRST_ROUND_DELAY_MS,
  fuseMs,
  MAX_ATTEMPTS_PER_ROUND,
  NETWORK_GRACE_MS,
  ROUNDS,
  roundPoints,
  scoringFor,
  speedBand,
} from "../shared/rules.ts";
import { puzzleNumber } from "../shared/dates.ts";
import type { AnswerOutcome, RevealRound, RunResult, RunStatus, RunView } from "../shared/api-types.ts";
import type { CompiledLadder } from "./content.ts";
import { matchAnswer } from "./match.ts";

export interface StoredRound {
  round: number;
  answer: string;
  elapsedMs: number;
  points: number;
}

export interface RunRecord {
  id: string;
  playerId: string;
  date: string;
  status: RunStatus;
  /** The round in play, or the round the run ended on. */
  currentRound: number;
  /** Server time when the current round's fuse lit (epoch ms). */
  roundStartedAt: number;
  score: number;
  rounds: StoredRound[];
  /** A near miss waiting for confirmation. `at`: when it was typed (missing on rows from older code). */
  pending: { round: number; canonical: string; at?: number } | null;
  attempts: number;
  /**
   * The last answer or confirmation, so a retried request gets the same outcome
   * without counting twice. Only the outcome is kept; the rest of the response
   * is rebuilt from the run. (Rows written before 22 December 2026 have a whole
   * `response` instead of an `outcome`.)
   */
  lastRequest: { id: string; outcome: Outcome } | { id: string; response: string } | null;
  shareCode: string;
  flagged: boolean;
  createdAt: number;
  finishedAt: number | null;
  version: number;
}

export interface PlayerRecord {
  id: string;
  displayName: string | null;
  createdAt: number;
  lastSeenDate: string;
  lastPlayedDate: string | null;
  streak: number;
  bestStreak: number;
  perfectDays: number;
}

/** Rounds answered faster than this look automated. */
const SUSPICIOUS_ELAPSED_MS = 400;
const SUSPICIOUS_ROUNDS = 3;
const REVEAL_SAMPLES = 6;

export function newRun(args: {
  id: string;
  playerId: string;
  date: string;
  shareCode: string;
  now: number;
}): RunRecord {
  return {
    id: args.id,
    playerId: args.playerId,
    date: args.date,
    status: "active",
    currentRound: 1,
    roundStartedAt: args.now + FIRST_ROUND_DELAY_MS,
    score: 0,
    rounds: [],
    pending: null,
    attempts: 0,
    lastRequest: null,
    shareCode: args.shareCode,
    flagged: false,
    createdAt: args.now,
    finishedAt: null,
    version: 0,
  };
}

/** Latest server time at which an answer for the current round still counts. */
export function lastAcceptedAt(run: RunRecord): number {
  return fuseEndsAt(run) + NETWORK_GRACE_MS;
}

/** Server time at which the current round's fuse burns out. */
export function fuseEndsAt(run: RunRecord): number {
  return run.roundStartedAt + fuseMs(run.currentRound);
}

function explode(run: RunRecord, at: number): void {
  run.status = "exploded";
  run.pending = null;
  run.finishedAt = at;
  finish(run);
}

function finish(run: RunRecord): void {
  const quick = run.rounds.filter((r) => r.elapsedMs < SUSPICIOUS_ELAPSED_MS).length;
  run.flagged = quick >= SUSPICIOUS_ROUNDS;
}

/** Applies the fuse: an active run whose time is up explodes. Returns true if it changed. */
export function settle(run: RunRecord, now: number): boolean {
  if (run.status !== "active") return false;
  if (now > lastAcceptedAt(run)) {
    explode(run, fuseEndsAt(run));
    return true;
  }
  return false;
}

/** `answeredAt` is when the accepted answer was typed; `now` is when it was accepted. */
function clearRound(run: RunRecord, canonical: string, answeredAt: number, now: number): number {
  const scoring = scoringFor(run.date);
  const elapsed = Math.max(0, answeredAt - run.roundStartedAt);
  const points = roundPoints(scoring, run.currentRound, Math.min(elapsed, fuseMs(run.currentRound)));
  run.rounds.push({ round: run.currentRound, answer: canonical, elapsedMs: elapsed, points });
  run.score += points;
  run.pending = null;
  run.attempts = 0;
  if (run.currentRound === ROUNDS) {
    run.status = "perfect";
    run.score += scoring.perfectBonus;
    run.finishedAt = now;
    finish(run);
  } else {
    run.currentRound += 1;
    run.roundStartedAt = now + BETWEEN_ROUNDS_MS;
  }
  return points;
}

export class RoundNotStartedError extends Error {}

export interface Outcome {
  outcome: AnswerOutcome;
  points?: number;
  suggestion?: string;
}

function guard(run: RunRecord, round: number, now: number): Outcome | null {
  if (settle(run, now)) return { outcome: "too_late" };
  if (run.status !== "active") return { outcome: "not_active" };
  if (round !== run.currentRound) return { outcome: "not_active" };
  if (now < run.roundStartedAt) throw new RoundNotStartedError();
  return null;
}

/** Checks a typed answer for `round`. Mutates the run. */
export function submitAnswer(
  run: RunRecord,
  ladder: CompiledLadder,
  round: number,
  text: string,
  now: number,
): Outcome {
  const blocked = guard(run, round, now);
  if (blocked) return blocked;
  if (run.attempts >= MAX_ATTEMPTS_PER_ROUND) return { outcome: "wrong" };
  run.attempts += 1;
  const category = ladder.categories[run.currentRound - 1]!;
  const result = matchAnswer(category.compiled, text);
  switch (result.kind) {
    case "correct":
      return { outcome: "correct", points: clearRound(run, result.canonical, now, now) };
    case "near_miss":
      run.pending = { round: run.currentRound, canonical: result.canonical, at: now };
      return { outcome: "near_miss", suggestion: result.canonical };
    case "wrong":
      run.pending = null;
      return { outcome: "wrong" };
  }
}

/** Accepts or rejects the pending near-miss correction. Mutates the run. */
export function confirmSuggestion(run: RunRecord, round: number, accept: boolean, now: number): Outcome {
  const blocked = guard(run, round, now);
  if (blocked) return blocked;
  const pending = run.pending;
  if (!pending || pending.round !== run.currentRound) return { outcome: "wrong" };
  if (!accept) {
    run.pending = null;
    return { outcome: "wrong" };
  }
  // The player knew the answer when they typed it, so checking the spelling costs no points.
  const answeredAt = scoringFor(run.date).nearMissKeepsTime ? (pending.at ?? now) : now;
  return { outcome: "correct", points: clearRound(run, pending.canonical, answeredAt, now) };
}

/**
 * The client reports that its fuse burned out. The server agrees only if its
 * own clock says so (with a small tolerance for clock rounding).
 */
export function reportTimeout(run: RunRecord, round: number, now: number): boolean {
  if (run.status !== "active" || round !== run.currentRound) return false;
  if (now >= fuseEndsAt(run) - 250) {
    explode(run, Math.min(now, fuseEndsAt(run)));
    return true;
  }
  return false;
}

/** Highest round the player saw: the one they exploded on, or 10. */
export function reachedRound(run: RunRecord): number {
  return run.currentRound;
}

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A stable sample of valid answers for a round, never the full list. */
export function sampleAnswers(all: readonly string[], exclude: string | null, seed: string, n = REVEAL_SAMPLES): string[] {
  return all
    .filter((a) => a !== exclude)
    .map((a) => ({ a, k: hash32(`${seed}|${a}`) }))
    .sort((x, y) => x.k - y.k)
    .slice(0, n)
    .map((x) => x.a);
}

/** What a finished round shows afterwards: the question, the player's answer and a few others. */
export function revealRound(ladder: CompiledLadder, date: string, round: number, yours: string | null): RevealRound {
  const c = ladder.categories[round - 1]!;
  return {
    round,
    title: c.title,
    rule: c.rule,
    yourAnswer: yours,
    samples: sampleAnswers(c.compiled.canonicals, yours, `${date}|${round}`),
    totalAnswers: c.compiled.canonicals.length,
  };
}

export function buildReveal(run: RunRecord, ladder: CompiledLadder): RevealRound[] {
  const out: RevealRound[] = [];
  for (let r = 1; r <= reachedRound(run); r++) {
    out.push(revealRound(ladder, run.date, r, run.rounds.find((x) => x.round === r)?.answer ?? null));
  }
  return out;
}

export function currentStreak(player: PlayerRecord | null, today: string, yesterday: string): number {
  if (!player || !player.lastPlayedDate) return 0;
  return player.lastPlayedDate === today || player.lastPlayedDate === yesterday ? player.streak : 0;
}

export function toRunView(
  run: RunRecord,
  ladder: CompiledLadder,
  now: number,
  extras: { rank: RunResult["rank"]; streak: RunResult["streak"] },
): RunView {
  const active = run.status === "active";
  const category = ladder.categories[run.currentRound - 1]!;
  return {
    date: run.date,
    puzzle: puzzleNumber(run.date),
    status: run.status,
    score: run.score,
    rounds: run.rounds.map((r) => ({
      round: r.round,
      answer: r.answer,
      elapsedMs: r.elapsedMs,
      points: r.points,
      band: speedBand(r.elapsedMs, fuseMs(r.round)),
    })),
    current: active
      ? {
          round: run.currentRound,
          title: category.title,
          rule: category.rule,
          startsAt: run.roundStartedAt,
          deadline: fuseEndsAt(run),
        }
      : null,
    pending: active && run.pending ? { suggestion: run.pending.canonical } : null,
    attemptsLeft: Math.max(0, MAX_ATTEMPTS_PER_ROUND - run.attempts),
    serverNow: now,
    result: active
      ? null
      : {
          reachedRound: reachedRound(run),
          perfect: run.status === "perfect",
          score: run.score,
          reveal: buildReveal(run, ladder),
          shareCode: run.shareCode,
          rank: extras.rank,
          streak: extras.streak,
        },
  };
}
