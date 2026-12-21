/**
 * Storage interface. Production uses Postgres (pg-store.ts); development and
 * tests can use the in-memory store below. Each method is at most one or two
 * database round trips, to keep within the free-tier budget.
 */
import type { LeaderboardEntry, StatsResponse } from "../shared/api-types.ts";
import { addDays } from "../shared/dates.ts";
import { fuseMs, NETWORK_GRACE_MS, ROUNDS } from "../shared/rules.ts";
import type { Ladder } from "./content.ts";
import type { PlayerRecord, RunRecord } from "./game.ts";

export type LadderStatus = "draft" | "approved" | "published";

export interface PlayerExport {
  player: Record<string, unknown>;
  runs: Record<string, unknown>[];
}

export interface Store {
  /** Today's ladder if it is approved or published, else null. */
  getLadder(date: string): Promise<Ladder | null>;
  putLadder(ladder: Ladder, status: LadderStatus): Promise<void>;
  /** Marks approved ladders up to `date` as published. Returns how many changed. */
  publishLadders(date: string): Promise<number>;
  /** For the health check: today's ladder status, and how many days in a row after it have a playable ladder. */
  schedule(today: string): Promise<{ today: LadderStatus | null; daysAhead: number }>;

  getPlayerAndRun(playerId: string, date: string): Promise<{ player: PlayerRecord | null; run: RunRecord | null }>;
  /**
   * Creates the player if needed (named `newPlayerName`), updates their streak
   * for `date`, and inserts `run` unless they already have one that day.
   * Returns the run that exists. Throws NameTakenError if a new player's name
   * already belongs to someone else; the caller retries with another name.
   */
  startRun(run: RunRecord, newPlayerName: string): Promise<{ player: PlayerRecord; run: RunRecord; created: boolean }>;
  /** Saves the run if its version still matches (optimistic locking). Bumps the version. */
  saveRun(run: RunRecord): Promise<boolean>;

  /** Rank of `score` among other finished, unflagged runs that day (the run itself excluded). */
  rank(date: string, score: number, now: number, excludeRunId: string): Promise<{ rank: number; total: number }>;
  stats(date: string, now: number): Promise<Omit<StatsResponse, "puzzle" | "killer">>;
  leaderboard(date: string, limit: number, now: number): Promise<LeaderboardEntry[]>;
  challenge(shareCode: string): Promise<{ run: RunRecord; displayName: string | null } | null>;

  exportPlayer(playerId: string): Promise<PlayerExport | null>;
  deletePlayer(playerId: string): Promise<boolean>;
  /**
   * Enforces retention: deletes players not seen since before `cutoffDate`, and the
   * runs from before it of players who still play. Returns how many of each.
   */
  purgeOld(cutoffDate: string): Promise<{ players: number; runs: number }>;
}

/** Turns the playable ladders from `today` on into the health check's answer. */
export function summariseSchedule(today: string, ladders: Map<string, LadderStatus>): { today: LadderStatus | null; daysAhead: number } {
  let daysAhead = 0;
  while (ladders.has(addDays(today, daysAhead + 1))) daysAhead++;
  return { today: ladders.get(today) ?? null, daysAhead };
}

export const ANONYMOUS_NAME = "Anonymous potato";

/** A new player's random name is already taken (names are unique). */
export class NameTakenError extends Error {
  constructor() {
    super("Player name already taken");
    this.name = "NameTakenError";
  }
}

/** A finished run, or an active one whose fuse has long burned out (abandoned tab). */
export function isFinished(run: RunRecord, now: number): boolean {
  return run.status !== "active" || now > run.roundStartedAt + fuseMs(run.currentRound) + NETWORK_GRACE_MS;
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

export function nextStreak(player: PlayerRecord, date: string): PlayerRecord {
  if (player.lastPlayedDate === date) return player;
  const streak = player.lastPlayedDate === addDays(date, -1) ? player.streak + 1 : 1;
  return { ...player, lastPlayedDate: date, streak, bestStreak: Math.max(player.bestStreak, streak) };
}

/** In-memory store for development and tests. Not for production: data lives in one process. */
export class MemoryStore implements Store {
  ladders = new Map<string, { ladder: Ladder; status: LadderStatus }>();
  players = new Map<string, PlayerRecord>();
  runs = new Map<string, RunRecord>(); // key: playerId|date

  /** Development fallback: serve this ladder for any date with no ladder of its own. */
  private readonly fallbackLadder: Ladder | null;
  constructor(fallbackLadder: Ladder | null = null) {
    this.fallbackLadder = fallbackLadder;
  }

  async getLadder(date: string): Promise<Ladder | null> {
    const entry = this.ladders.get(date);
    if (entry && entry.status !== "draft") return clone(entry.ladder);
    return this.fallbackLadder ? { ...clone(this.fallbackLadder), date } : null;
  }

  async putLadder(ladder: Ladder, status: LadderStatus): Promise<void> {
    this.ladders.set(ladder.date, { ladder: clone(ladder), status });
  }

  async publishLadders(date: string): Promise<number> {
    let n = 0;
    for (const [d, e] of this.ladders) {
      if (d <= date && e.status === "approved") {
        e.status = "published";
        n++;
      }
    }
    return n;
  }

  async schedule(today: string) {
    // The development fallback serves its ladder every day.
    if (this.fallbackLadder && this.ladders.size === 0) return { today: "published" as const, daysAhead: 30 };
    const playable = [...this.ladders].filter(([, e]) => e.status !== "draft").map(([d, e]) => [d, e.status] as const);
    return summariseSchedule(today, new Map(playable));
  }

  async getPlayerAndRun(playerId: string, date: string) {
    const player = this.players.get(playerId) ?? null;
    const run = this.runs.get(`${playerId}|${date}`) ?? null;
    return { player: player && clone(player), run: run && clone(run) };
  }

  async startRun(run: RunRecord, newPlayerName: string) {
    const existingPlayer = this.players.get(run.playerId);
    if (!existingPlayer && [...this.players.values()].some((p) => p.displayName === newPlayerName)) {
      throw new NameTakenError();
    }
    let player: PlayerRecord = existingPlayer ?? {
      id: run.playerId,
      displayName: newPlayerName,
      createdAt: run.createdAt,
      lastSeenDate: run.date,
      lastPlayedDate: null,
      streak: 0,
      bestStreak: 0,
      perfectDays: 0,
    };
    player = { ...nextStreak(player, run.date), lastSeenDate: run.date };
    this.players.set(player.id, player);
    const key = `${run.playerId}|${run.date}`;
    const existing = this.runs.get(key);
    if (existing) return { player: clone(player), run: clone(existing), created: false };
    this.runs.set(key, clone(run));
    return { player: clone(player), run: clone(run), created: true };
  }

  async saveRun(run: RunRecord): Promise<boolean> {
    const key = `${run.playerId}|${run.date}`;
    const existing = this.runs.get(key);
    if (!existing || existing.version !== run.version) return false;
    const becamePerfect = existing.status !== "perfect" && run.status === "perfect";
    run.version += 1;
    this.runs.set(key, clone(run));
    if (becamePerfect) {
      const p = this.players.get(run.playerId);
      if (p) p.perfectDays += 1;
    }
    return true;
  }

  private finishedRuns(date: string, now: number): RunRecord[] {
    return [...this.runs.values()].filter((r) => r.date === date && isFinished(r, now));
  }

  async rank(date: string, score: number, now: number, excludeRunId: string) {
    const runs = this.finishedRuns(date, now).filter((r) => !r.flagged && r.id !== excludeRunId);
    return { rank: runs.filter((r) => r.score > score).length + 1, total: runs.length };
  }

  async stats(date: string, now: number) {
    const all = [...this.runs.values()].filter((r) => r.date === date);
    const finished = all.filter((r) => isFinished(r, now));
    const reached = new Array<number>(ROUNDS).fill(0);
    const exploded = new Array<number>(ROUNDS).fill(0);
    let perfect = 0;
    for (const r of finished) {
      for (let i = 0; i < r.currentRound; i++) reached[i]! += 1;
      if (r.status === "perfect") perfect++;
      else exploded[r.currentRound - 1]! += 1;
    }
    return { date, players: all.length, finished: finished.length, reached, exploded, perfect };
  }

  async leaderboard(date: string, limit: number, now: number) {
    const runs = this.finishedRuns(date, now)
      .filter((r) => !r.flagged)
      .sort((a, b) => b.score - a.score || (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
    return runs.slice(0, limit).map((r) => ({
      rank: runs.filter((x) => x.score > r.score).length + 1,
      name: this.players.get(r.playerId)?.displayName ?? ANONYMOUS_NAME,
      score: r.score,
      round: r.currentRound,
      perfect: r.status === "perfect",
    }));
  }

  async challenge(shareCode: string) {
    for (const r of this.runs.values()) {
      if (r.shareCode === shareCode) {
        return { run: clone(r), displayName: this.players.get(r.playerId)?.displayName ?? null };
      }
    }
    return null;
  }

  async exportPlayer(playerId: string): Promise<PlayerExport | null> {
    const player = this.players.get(playerId);
    if (!player) return null;
    return {
      player: { ...player, createdAt: new Date(player.createdAt).toISOString() },
      runs: [...this.runs.values()]
        .filter((r) => r.playerId === playerId)
        .map((r) => ({
          id: r.id,
          date: r.date,
          status: r.status,
          roundReached: r.currentRound,
          score: r.score,
          rounds: r.rounds,
          roundStartedAt: new Date(r.roundStartedAt).toISOString(),
          attemptsThisRound: r.attempts,
          pendingSuggestion: r.pending,
          lastReply: r.lastRequest,
          shareCode: r.shareCode,
          startedAt: new Date(r.createdAt).toISOString(),
          finishedAt: r.finishedAt === null ? null : new Date(r.finishedAt).toISOString(),
          flagged: r.flagged,
          timesSaved: r.version,
        })),
    };
  }

  async deletePlayer(playerId: string) {
    const existed = this.players.delete(playerId);
    for (const [k, r] of this.runs) if (r.playerId === playerId) this.runs.delete(k);
    return existed;
  }

  async purgeOld(cutoffDate: string) {
    let players = 0;
    for (const p of [...this.players.values()]) {
      if (p.lastSeenDate < cutoffDate) {
        await this.deletePlayer(p.id);
        players++;
      }
    }
    let runs = 0;
    for (const [key, r] of [...this.runs]) {
      if (r.date < cutoffDate) {
        this.runs.delete(key);
        runs++;
      }
    }
    return { players, runs };
  }
}
