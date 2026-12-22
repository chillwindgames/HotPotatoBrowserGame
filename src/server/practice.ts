/**
 * Practice mode: after a run explodes, the player may play the rest of the
 * day's ladder for fun.
 *
 * Nothing here can touch a score, a streak, the leaderboard or the daily
 * stats, because practice never writes to the database. The whole practice
 * session is a small signed token that the browser holds and sends back with
 * each request. The signature ties it to one player and stops the browser from
 * editing it, so a round is only shown once the rounds before it are over.
 */
import { z } from "zod";
import type { AnswerOutcome, PracticeView } from "../shared/api-types.ts";
import {
  BETWEEN_ROUNDS_MS,
  FIRST_ROUND_DELAY_MS,
  fuseMs,
  MAX_ATTEMPTS_PER_ROUND,
  NETWORK_GRACE_MS,
  ROUNDS,
} from "../shared/rules.ts";
import type { CompiledLadder } from "./content.ts";
import { revealRound, RoundNotStartedError, type RunRecord } from "./game.ts";
import { matchAnswer } from "./match.ts";

/** Answers are kept as positions in the round's answer list, so the token stays small. */
const answerIndex = z.number().int().min(0);

const practiceSchema = z.object({
  date: z.string(),
  /** The first practice round: the one after the round the run ended on. */
  first: z.number().int().min(2).max(ROUNDS),
  /** Server time when the current round's fuse lights (epoch ms). */
  startsAt: z.number(),
  attempts: z.number().int().min(0),
  /** A near miss waiting for confirmation. */
  pending: answerIndex.nullable(),
  /** One entry per finished practice round: the accepted answer, or null for a miss. */
  played: z.array(answerIndex.nullable()).max(ROUNDS - 1),
});

export type PracticeState = z.output<typeof practiceSchema>;

export interface PracticeOutcome {
  outcome: AnswerOutcome;
  suggestion?: string;
}

/** Practice is for runs that exploded with rounds left to see. */
export function canPractise(run: RunRecord | null): run is RunRecord {
  return run !== null && run.status === "exploded" && run.currentRound < ROUNDS;
}

export function newPractice(run: RunRecord, now: number): PracticeState {
  return {
    date: run.date,
    first: run.currentRound + 1,
    startsAt: now + FIRST_ROUND_DELAY_MS,
    attempts: 0,
    pending: null,
    played: [],
  };
}

/** Coming back after a reload or a break: the current round gets a fresh fuse. */
export function resumePractice(p: PracticeState, now: number): void {
  p.startsAt = now + FIRST_ROUND_DELAY_MS;
  p.pending = null;
}

/** The round in play, or null when every round is over. */
function currentRound(p: PracticeState): number | null {
  const round = p.first + p.played.length;
  return round <= ROUNDS ? round : null;
}

function nextRound(p: PracticeState, answer: number | null, now: number): void {
  p.played.push(answer);
  p.startsAt = now + BETWEEN_ROUNDS_MS;
  p.attempts = 0;
  p.pending = null;
}

/** The same checks as a real run, except that a burned-out fuse moves on to the next round. */
function guard(p: PracticeState, round: number, now: number): PracticeOutcome | null {
  if (round !== currentRound(p)) return { outcome: "not_active" };
  if (now < p.startsAt) throw new RoundNotStartedError();
  if (now > p.startsAt + fuseMs(round) + NETWORK_GRACE_MS) {
    nextRound(p, null, now);
    return { outcome: "too_late" };
  }
  return null;
}

export function practiceAnswer(p: PracticeState, ladder: CompiledLadder, round: number, text: string, now: number): PracticeOutcome {
  const blocked = guard(p, round, now);
  if (blocked) return blocked;
  if (p.attempts >= MAX_ATTEMPTS_PER_ROUND) return { outcome: "wrong" };
  p.attempts += 1;
  const { compiled } = ladder.categories[round - 1]!;
  const result = matchAnswer(compiled, text);
  if (result.kind === "wrong") {
    p.pending = null;
    return { outcome: "wrong" };
  }
  const index = compiled.canonicals.indexOf(result.canonical);
  if (result.kind === "near_miss") {
    p.pending = index;
    return { outcome: "near_miss", suggestion: result.canonical };
  }
  nextRound(p, index, now);
  return { outcome: "correct" };
}

export function practiceConfirm(p: PracticeState, round: number, accept: boolean, now: number): PracticeOutcome {
  const blocked = guard(p, round, now);
  if (blocked) return blocked;
  if (!accept || p.pending === null) {
    p.pending = null;
    return { outcome: "wrong" };
  }
  nextRound(p, p.pending, now);
  return { outcome: "correct" };
}

/** The browser reports a burned-out fuse; the server's own clock has to agree (as in a real run). */
export function practiceTimeout(p: PracticeState, round: number, now: number): PracticeOutcome {
  if (round !== currentRound(p) || now < p.startsAt + fuseMs(round) - 250) return { outcome: "not_active" };
  nextRound(p, null, now);
  return { outcome: "too_late" };
}

export function toPracticeView(p: PracticeState, ladder: CompiledLadder, token: string, now: number): PracticeView {
  const round = currentRound(p);
  const answerAt = (r: number, i: number | null) => (i === null ? null : (ladder.categories[r - 1]!.compiled.canonicals[i] ?? null));
  const rounds = p.played.map((i, n) => ({ round: p.first + n, answer: answerAt(p.first + n, i) }));
  const category = round === null ? null : ladder.categories[round - 1]!;
  return {
    date: p.date,
    rounds,
    current:
      round === null
        ? null
        : { round, title: category!.title, rule: category!.rule, startsAt: p.startsAt, deadline: p.startsAt + fuseMs(round) },
    pending: round !== null && p.pending !== null ? { suggestion: answerAt(round, p.pending) ?? "" } : null,
    reveal: round === null ? rounds.map((r) => revealRound(ladder, p.date, r.round, r.answer)) : null,
    token,
    serverNow: now,
  };
}

// ---------- the signed token ----------

/** Makes a keyed hash of a text; the API passes one that uses its server secret. */
export type Sign = (text: string) => Promise<string>;

const signedText = (playerId: string, payload: string) => `practice|${playerId}|${payload}`;

export async function sealPractice(p: PracticeState, playerId: string, sign: Sign): Promise<string> {
  const payload = Buffer.from(JSON.stringify(p)).toString("base64url");
  return `${payload}.${await sign(signedText(playerId, payload))}`;
}

/** The state in `token`, or null if this server did not make it for this player. */
export async function openPractice(
  token: string,
  playerId: string,
  sign: Sign,
  equal: (a: string, b: string) => Promise<boolean>,
): Promise<PracticeState | null> {
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length > 0) return null;
  if (!(await equal(signature, await sign(signedText(playerId, payload))))) return null;
  try {
    const parsed = practiceSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
