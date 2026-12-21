/**
 * Postgres store. Every method is one round trip unless noted, so a typical
 * API call costs at most two queries (README section 13).
 *
 * Dates are passed and read as text (YYYY-MM-DD) and timestamps as epoch
 * milliseconds, so behaviour does not depend on driver type parsing.
 */
import type { LeaderboardEntry } from "../shared/api-types.ts";
import { ROUNDS } from "../shared/rules.ts";
import type { Ladder } from "./content.ts";
import { lastAcceptedAt, type PlayerRecord, type RunRecord, type StoredRound } from "./game.ts";
import { ANONYMOUS_NAME, NameTakenError, summariseSchedule, type LadderStatus, type PlayerExport, type Store } from "./store.ts";

/** The one thing the store needs from a driver: parameterised queries returning rows. */
export interface Sql {
  query(text: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
}

const ms = (col: string) => `(extract(epoch from ${col}) * 1000)::float8`;
const ts = (param: string) => `to_timestamp(${param}::float8 / 1000)`;

const PLAYER_COLS = (a: string) => `
  ${a}.id::text as p_id, ${a}.display_name as p_display_name, ${ms(`${a}.created_at`)} as p_created_at,
  ${a}.last_seen_date::text as p_last_seen_date, ${a}.last_played_date::text as p_last_played_date,
  ${a}.streak as p_streak, ${a}.best_streak as p_best_streak, ${a}.perfect_days as p_perfect_days`;

const RUN_COLS = (a: string) => `
  ${a}.id::text as r_id, ${a}.player_id::text as r_player_id, ${a}.date::text as r_date, ${a}.status as r_status,
  ${a}.current_round as r_current_round, ${ms(`${a}.round_started_at`)} as r_round_started_at,
  ${a}.score as r_score, ${a}.rounds as r_rounds, ${a}.pending as r_pending, ${a}.attempts as r_attempts,
  ${a}.last_request as r_last_request, ${a}.share_code as r_share_code, ${a}.flagged as r_flagged,
  ${ms(`${a}.created_at`)} as r_created_at, ${ms(`${a}.finished_at`)} as r_finished_at, ${a}.version as r_version`;

const FINISHED = (a: string, nowParam: string) => `(${a}.status <> 'active' or ${a}.expires_at < ${ts(nowParam)})`;

function toPlayer(row: Record<string, unknown>): PlayerRecord | null {
  if (row.p_id == null) return null;
  return {
    id: String(row.p_id),
    displayName: (row.p_display_name as string | null) ?? null,
    createdAt: Number(row.p_created_at),
    lastSeenDate: String(row.p_last_seen_date),
    lastPlayedDate: (row.p_last_played_date as string | null) ?? null,
    streak: Number(row.p_streak),
    bestStreak: Number(row.p_best_streak),
    perfectDays: Number(row.p_perfect_days),
  };
}

function toRun(row: Record<string, unknown>): RunRecord | null {
  if (row.r_id == null) return null;
  return {
    id: String(row.r_id),
    playerId: String(row.r_player_id),
    date: String(row.r_date),
    status: row.r_status as RunRecord["status"],
    currentRound: Number(row.r_current_round),
    roundStartedAt: Number(row.r_round_started_at),
    score: Number(row.r_score),
    rounds: (row.r_rounds as StoredRound[]) ?? [],
    pending: (row.r_pending as RunRecord["pending"]) ?? null,
    attempts: Number(row.r_attempts),
    lastRequest: (row.r_last_request as RunRecord["lastRequest"]) ?? null,
    shareCode: String(row.r_share_code),
    flagged: Boolean(row.r_flagged),
    createdAt: Number(row.r_created_at),
    finishedAt: row.r_finished_at == null ? null : Number(row.r_finished_at),
    version: Number(row.r_version),
  };
}

const json = (v: unknown) => (v == null ? null : JSON.stringify(v));

/** Upserts a player and touches last_seen_date. Used as a CTE. $1 = id, $2 = date. */
const UPSERT_PLAYER = `
  insert into player (id, last_seen_date) values ($1::uuid, $2::date)
  on conflict (id) do update set last_seen_date = greatest(player.last_seen_date, excluded.last_seen_date)
  returning id`;

export class PgStore implements Store {
  private readonly sql: Sql;
  constructor(sql: Sql) {
    this.sql = sql;
  }

  async getLadder(date: string): Promise<Ladder | null> {
    const rows = await this.sql.query(
      `select c.round, c.title, c.rule, c.difficulty, c.rejects,
              coalesce(json_agg(json_build_object('canonical', a.canonical, 'aliases', a.aliases) order by a.position, a.id)
                       filter (where a.id is not null), '[]') as answers
         from ladder l
         join category c on c.ladder_date = l.date
         left join answer a on a.category_id = c.id
        where l.date = $1::date and l.status in ('approved', 'published')
        group by c.id
        order by c.round`,
      [date],
    );
    if (rows.length !== ROUNDS) return null;
    return {
      date,
      categories: rows.map((r) => ({
        round: Number(r.round),
        title: String(r.title),
        rule: String(r.rule),
        difficulty: Number(r.difficulty),
        answers: r.answers as Ladder["categories"][number]["answers"],
        rejects: (r.rejects as string[] | null) ?? [],
      })),
    };
  }

  /** Two statements: delete the old copy (cascades), then insert everything in one. */
  async putLadder(ladder: Ladder, status: LadderStatus): Promise<void> {
    await this.sql.query(`delete from ladder where date = $1::date`, [ladder.date]);
    const categories = ladder.categories.map(({ round, title, rule, difficulty, rejects }) => ({
      round,
      title,
      rule,
      difficulty,
      rejects,
    }));
    const answers = ladder.categories.flatMap((c) =>
      c.answers.map((a, position) => ({ round: c.round, position, canonical: a.canonical, aliases: a.aliases })),
    );
    await this.sql.query(
      `with l as (
         insert into ladder (date, status, published_at)
         values ($1::date, $2, case when $2 = 'published' then now() end) returning date
       ), c as (
         insert into category (ladder_date, round, title, rule, difficulty, rejects)
         select l.date, x.round, x.title, x.rule, x.difficulty, array(select jsonb_array_elements_text(x.rejects))
           from l, jsonb_to_recordset($3::jsonb) as x(round int, title text, rule text, difficulty int, rejects jsonb)
         returning id, round
       )
       insert into answer (category_id, position, canonical, aliases)
       select c.id, a.position, a.canonical, array(select jsonb_array_elements_text(a.aliases))
         from c join jsonb_to_recordset($4::jsonb) as a(round int, position int, canonical text, aliases jsonb) on a.round = c.round`,
      [ladder.date, status, JSON.stringify(categories), JSON.stringify(answers)],
    );
  }

  async publishLadders(date: string): Promise<number> {
    const rows = await this.sql.query(
      `update ladder set status = 'published', published_at = now()
        where date <= $1::date and status = 'approved' returning date`,
      [date],
    );
    return rows.length;
  }

  async schedule(today: string) {
    const rows = await this.sql.query(
      `select date::text as date, status from ladder
        where date between $1::date and $1::date + 30 and status in ('approved', 'published')`,
      [today],
    );
    return summariseSchedule(today, new Map(rows.map((r) => [String(r.date), r.status as LadderStatus])));
  }

  async getPlayerAndRun(playerId: string, date: string) {
    const rows = await this.sql.query(
      `select ${PLAYER_COLS("p")}, ${RUN_COLS("r")}
         from player p left join run r on r.player_id = p.id and r.date = $2::date
        where p.id = $1::uuid`,
      [playerId, date],
    );
    const row = rows[0];
    return { player: row ? toPlayer(row) : null, run: row ? toRun(row) : null };
  }

  async startRun(run: RunRecord, newPlayerName: string) {
    // Upsert the player with the streak for this date, then insert the run if there is none.
    // A new player gets `newPlayerName`; an existing player keeps their name.
    const rows = await this.sql
      .query(
      `with p as (
         insert into player (id, last_seen_date, last_played_date, streak, best_streak, created_at, display_name)
         values ($1::uuid, $2::date, $2::date, 1, 1, ${ts("$13")}, $14)
         on conflict (id) do update set
           last_seen_date = greatest(player.last_seen_date, excluded.last_seen_date),
           streak = case when player.last_played_date = $2::date then player.streak
                         when player.last_played_date = $2::date - 1 then player.streak + 1
                         else 1 end,
           best_streak = greatest(player.best_streak,
                         case when player.last_played_date = $2::date then player.streak
                              when player.last_played_date = $2::date - 1 then player.streak + 1
                              else 1 end),
           last_played_date = $2::date
         returning *
       ), r as (
         insert into run (id, player_id, date, status, current_round, round_started_at, expires_at,
                          score, rounds, pending, attempts, share_code, created_at, version)
         select $3::uuid, p.id, $2::date, $4, $5, ${ts("$6")}, ${ts("$7")}, $8, $9::jsonb, $10::jsonb, $11, $12,
                ${ts("$13")}, 0
           from p
         on conflict (player_id, date) do nothing
         returning *
       )
       select ${PLAYER_COLS("p")}, ${RUN_COLS("r")} from p left join r on true`,
      [
        run.playerId,
        run.date,
        run.id,
        run.status,
        run.currentRound,
        run.roundStartedAt,
        expiresAt(run),
        run.score,
        JSON.stringify(run.rounds),
        json(run.pending),
        run.attempts,
        run.shareCode,
        run.createdAt,
        newPlayerName,
      ],
      )
      .catch((e: unknown) => {
        const err = e as { code?: string; constraint?: string };
        if (err.code === "23505" && err.constraint === "player_display_name_key") throw new NameTakenError();
        throw e;
      });
    const row = rows[0]!;
    const player = toPlayer(row)!;
    const created = toRun(row);
    if (created) return { player, run: created, created: true };
    const existing = await this.getPlayerAndRun(run.playerId, run.date);
    return { player, run: existing.run!, created: false };
  }

  async saveRun(run: RunRecord): Promise<boolean> {
    const rows = await this.sql.query(
      `with old as (select status from run where id = $1::uuid),
       u as (
         update run set status = $3, current_round = $4, round_started_at = ${ts("$5")}, expires_at = ${ts("$6")},
                score = $7, rounds = $8::jsonb, pending = $9::jsonb, attempts = $10, last_request = $11::jsonb,
                flagged = $12, finished_at = ${ts("$13")}, version = version + 1
          where id = $1::uuid and version = $2
          returning player_id, status
       ), pp as (
         update player set perfect_days = perfect_days + 1
          where id = (select player_id from u)
            and (select status from u) = 'perfect' and (select status from old) <> 'perfect'
       )
       select count(*)::int as n from u`,
      [
        run.id,
        run.version,
        run.status,
        run.currentRound,
        run.roundStartedAt,
        expiresAt(run),
        run.score,
        JSON.stringify(run.rounds),
        json(run.pending),
        run.attempts,
        json(run.lastRequest),
        run.flagged,
        run.finishedAt,
      ],
    );
    const ok = Number(rows[0]?.n) === 1;
    if (ok) run.version += 1;
    return ok;
  }

  async rank(date: string, score: number, now: number, excludeRunId: string) {
    const rows = await this.sql.query(
      `select (count(*) filter (where score > $2))::int + 1 as rank, count(*)::int as total
         from run r where r.date = $1::date and not r.flagged and ${FINISHED("r", "$3")} and r.id <> $4::uuid`,
      [date, score, now, excludeRunId],
    );
    return { rank: Number(rows[0]!.rank), total: Number(rows[0]!.total) };
  }

  async stats(date: string, now: number) {
    const rows = await this.sql.query(
      `select r.current_round as round, r.status = 'perfect' as perfect, ${FINISHED("r", "$2")} as finished,
              count(*)::int as n
         from run r where r.date = $1::date group by 1, 2, 3`,
      [date, now],
    );
    const reached = new Array<number>(ROUNDS).fill(0);
    const exploded = new Array<number>(ROUNDS).fill(0);
    let players = 0;
    let finished = 0;
    let perfect = 0;
    for (const row of rows) {
      const n = Number(row.n);
      const round = Number(row.round);
      players += n;
      if (!row.finished) continue;
      finished += n;
      for (let i = 0; i < round; i++) reached[i]! += n;
      if (row.perfect) perfect += n;
      else exploded[round - 1]! += n;
    }
    return { date, players, finished, reached, exploded, perfect };
  }

  async leaderboard(date: string, limit: number, now: number) {
    const rows = await this.sql.query(
      `select rank() over (order by r.score desc)::int as rank, coalesce(p.display_name, $4) as name,
              r.score, r.current_round as round, r.status = 'perfect' as perfect
         from run r join player p on p.id = r.player_id
        where r.date = $1::date and not r.flagged and ${FINISHED("r", "$2")}
        order by r.score desc, r.finished_at asc nulls last, r.id
        limit $3`,
      [date, now, limit, ANONYMOUS_NAME],
    );
    return rows.map(
      (r): LeaderboardEntry => ({
        rank: Number(r.rank),
        name: String(r.name),
        score: Number(r.score),
        round: Number(r.round),
        perfect: Boolean(r.perfect),
      }),
    );
  }

  async challenge(shareCode: string) {
    const rows = await this.sql.query(
      `select ${RUN_COLS("r")}, p.display_name from run r join player p on p.id = r.player_id where r.share_code = $1`,
      [shareCode],
    );
    const row = rows[0];
    if (!row) return null;
    return { run: toRun(row)!, displayName: (row.display_name as string | null) ?? null };
  }

  async exportPlayer(playerId: string): Promise<PlayerExport | null> {
    const rows = await this.sql.query(
      `select json_build_object(
                'id', p.id, 'displayName', p.display_name, 'createdAt', p.created_at,
                'lastSeenDate', p.last_seen_date, 'lastPlayedDate', p.last_played_date,
                'streak', p.streak, 'bestStreak', p.best_streak, 'perfectDays', p.perfect_days) as player,
              (select coalesce(json_agg(json_build_object(
                  'id', r.id, 'date', r.date, 'status', r.status, 'roundReached', r.current_round, 'score', r.score,
                  'rounds', r.rounds, 'roundStartedAt', r.round_started_at, 'expiresAt', r.expires_at,
                  'attemptsThisRound', r.attempts, 'pendingSuggestion', r.pending,
                  'lastReply', r.last_request,
                  'shareCode', r.share_code, 'startedAt', r.created_at,
                  'finishedAt', r.finished_at, 'flagged', r.flagged,
                  'timesSaved', r.version) order by r.date), '[]')
                 from run r where r.player_id = p.id) as runs
         from player p where p.id = $1::uuid`,
      [playerId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      player: row.player as Record<string, unknown>,
      runs: row.runs as Record<string, unknown>[],
    };
  }

  async deletePlayer(playerId: string) {
    // Runs cascade.
    const rows = await this.sql.query(`delete from player where id = $1::uuid returning id`, [playerId]);
    return rows.length === 1;
  }

  /** Two statements: a purged player's runs go with the player, and are not counted as old runs. */
  async purgeOld(cutoffDate: string) {
    const players = await this.sql.query(
      `with d as (delete from player where last_seen_date < $1::date returning id) select count(*)::int as n from d`,
      [cutoffDate],
    );
    const runs = await this.sql.query(
      `with d as (delete from run where date < $1::date returning id) select count(*)::int as n from d`,
      [cutoffDate],
    );
    return { players: Number(players[0]!.n), runs: Number(runs[0]!.n) };
  }
}

/** After this server time an active run counts as finished (exploded). */
function expiresAt(run: RunRecord): number {
  return run.status === "active" ? lastAcceptedAt(run) : (run.finishedAt ?? run.createdAt);
}
