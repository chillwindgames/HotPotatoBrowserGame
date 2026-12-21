/**
 * Storage interface. Production uses Postgres (pg-store.ts); development and
 * tests can use the in-memory store below. Each method is at most one or two
 * database round trips, to keep within the free-tier budget.
 */
import type { LeaderboardEntry, LeagueSummary, StatsResponse } from "../shared/api-types.ts";
import { addDays } from "../shared/dates.ts";
import { FUSE_MS, NETWORK_GRACE_MS, ROUNDS } from "../shared/rules.ts";
import type { Ladder } from "./content.ts";
import type { PlayerRecord, RunRecord } from "./game.ts";

export type LadderStatus = "draft" | "approved" | "published";

export interface PlayerExport {
  player: Record<string, unknown>;
  runs: Record<string, unknown>[];
  leagues: LeagueSummary[];
}

export interface Store {
  /** Today's ladder if it is approved or published, else null. */
  getLadder(date: string): Promise<Ladder | null>;
  putLadder(ladder: Ladder, status: LadderStatus): Promise<void>;
  /** Marks approved ladders up to `date` as published. Returns how many changed. */
  publishLadders(date: string): Promise<number>;

  getPlayerAndRun(playerId: string, date: string): Promise<{ player: PlayerRecord | null; run: RunRecord | null }>;
  /**
   * Creates the player if needed, updates their streak for `date`, and inserts
   * `run` unless they already have one that day. Returns the run that exists.
   */
  startRun(run: RunRecord): Promise<{ player: PlayerRecord; run: RunRecord; created: boolean }>;
  /** Saves the run if its version still matches (optimistic locking). Bumps the version. */
  saveRun(run: RunRecord): Promise<boolean>;

  /** Rank of `score` among other finished, unflagged runs that day (the run itself excluded). */
  rank(date: string, score: number, now: number, excludeRunId: string): Promise<{ rank: number; total: number }>;
  stats(date: string, now: number): Promise<Omit<StatsResponse, "puzzle" | "killer">>;
  leaderboard(date: string, limit: number, now: number, playerIds?: readonly string[]): Promise<LeaderboardEntry[]>;
  challenge(shareCode: string): Promise<{ run: RunRecord; displayName: string | null } | null>;

  setDisplayName(playerId: string, name: string | null, today: string): Promise<void>;
  exportPlayer(playerId: string): Promise<PlayerExport | null>;
  deletePlayer(playerId: string): Promise<boolean>;
  /** Deletes players not seen since before `cutoffDate`. Returns how many. */
  purgeInactive(cutoffDate: string): Promise<number>;

  createLeague(playerId: string, name: string, code: string, today: string): Promise<LeagueSummary>;
  joinLeague(playerId: string, code: string, today: string): Promise<LeagueSummary | null>;
  leaveLeague(playerId: string, code: string): Promise<boolean>;
  listLeagues(playerId: string): Promise<LeagueSummary[]>;
  /** League members' ids, or null if the league does not exist or the player is not in it. */
  leagueMembers(code: string, playerId: string): Promise<{ league: LeagueSummary; memberIds: string[] } | null>;
  leaguesOwnedCount(playerId: string): Promise<number>;
}

export const MAX_LEAGUE_MEMBERS = 200;
export const ANONYMOUS_NAME = "Anonymous potato";
export const MAX_LEAGUES_PER_PLAYER = 20;

/** A finished run, or an active one whose fuse has long burned out (abandoned tab). */
export function isFinished(run: RunRecord, now: number): boolean {
  return run.status !== "active" || now > run.roundStartedAt + FUSE_MS + NETWORK_GRACE_MS;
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
  leagues = new Map<string, { id: string; name: string; code: string; ownerId: string | null; members: Set<string> }>();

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

  async getPlayerAndRun(playerId: string, date: string) {
    const player = this.players.get(playerId) ?? null;
    const run = this.runs.get(`${playerId}|${date}`) ?? null;
    return { player: player && clone(player), run: run && clone(run) };
  }

  async startRun(run: RunRecord) {
    const existingPlayer = this.players.get(run.playerId);
    let player: PlayerRecord = existingPlayer ?? {
      id: run.playerId,
      displayName: null,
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

  async leaderboard(date: string, limit: number, now: number, playerIds?: readonly string[]) {
    const ids = playerIds ? new Set(playerIds) : null;
    const runs = this.finishedRuns(date, now)
      .filter((r) => !r.flagged && (!ids || ids.has(r.playerId)))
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

  private ensurePlayer(playerId: string, today: string): PlayerRecord {
    let p = this.players.get(playerId);
    if (!p) {
      p = {
        id: playerId,
        displayName: null,
        createdAt: Date.now(),
        lastSeenDate: today,
        lastPlayedDate: null,
        streak: 0,
        bestStreak: 0,
        perfectDays: 0,
      };
      this.players.set(playerId, p);
    }
    p.lastSeenDate = today;
    return p;
  }

  async setDisplayName(playerId: string, name: string | null, today: string) {
    this.ensurePlayer(playerId, today).displayName = name;
  }

  async exportPlayer(playerId: string): Promise<PlayerExport | null> {
    const player = this.players.get(playerId);
    if (!player) return null;
    return {
      player: { ...player, createdAt: new Date(player.createdAt).toISOString() },
      runs: [...this.runs.values()]
        .filter((r) => r.playerId === playerId)
        .map((r) => ({
          date: r.date,
          status: r.status,
          roundReached: r.currentRound,
          score: r.score,
          rounds: r.rounds,
          shareCode: r.shareCode,
          startedAt: new Date(r.createdAt).toISOString(),
          finishedAt: r.finishedAt === null ? null : new Date(r.finishedAt).toISOString(),
          flagged: r.flagged,
        })),
      leagues: await this.listLeagues(playerId),
    };
  }

  async deletePlayer(playerId: string) {
    const existed = this.players.delete(playerId);
    for (const [k, r] of this.runs) if (r.playerId === playerId) this.runs.delete(k);
    for (const l of this.leagues.values()) {
      l.members.delete(playerId);
      if (l.ownerId === playerId) l.ownerId = null;
    }
    return existed;
  }

  async purgeInactive(cutoffDate: string) {
    let n = 0;
    for (const p of [...this.players.values()]) {
      if (p.lastSeenDate < cutoffDate) {
        await this.deletePlayer(p.id);
        n++;
      }
    }
    return n;
  }

  private summary(l: { name: string; code: string; members: Set<string> }): LeagueSummary {
    return { code: l.code, name: l.name, members: l.members.size };
  }

  async createLeague(playerId: string, name: string, code: string, today: string) {
    this.ensurePlayer(playerId, today);
    const league = { id: crypto.randomUUID(), name, code, ownerId: playerId, members: new Set([playerId]) };
    this.leagues.set(code, league);
    return this.summary(league);
  }

  async joinLeague(playerId: string, code: string, today: string) {
    const l = this.leagues.get(code);
    if (!l) return null;
    if (!l.members.has(playerId) && l.members.size >= MAX_LEAGUE_MEMBERS) return null;
    this.ensurePlayer(playerId, today);
    l.members.add(playerId);
    return this.summary(l);
  }

  async leaveLeague(playerId: string, code: string) {
    const l = this.leagues.get(code);
    if (!l) return false;
    const removed = l.members.delete(playerId);
    if (l.members.size === 0) this.leagues.delete(code);
    return removed;
  }

  async listLeagues(playerId: string) {
    return [...this.leagues.values()].filter((l) => l.members.has(playerId)).map((l) => this.summary(l));
  }

  async leagueMembers(code: string, playerId: string) {
    const l = this.leagues.get(code);
    if (!l || !l.members.has(playerId)) return null;
    return { league: this.summary(l), memberIds: [...l.members] };
  }

  async leaguesOwnedCount(playerId: string) {
    return [...this.leagues.values()].filter((l) => l.ownerId === playerId).length;
  }
}
