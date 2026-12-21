/**
 * Postgres store. Every method is one round trip unless noted, so a typical
 * API call costs at most two queries (README section 13).
 *
 * Dates are passed and read as text (YYYY-MM-DD) and timestamps as epoch
 * milliseconds, so behaviour does not depend on driver type parsing.
 */
import type { LeaderboardEntry, LeagueSummary } from "../shared/api-types.ts";
import { ROUNDS } from "../shared/rules.ts";
import type { Ladder } from "./content.ts";
import { lastAcceptedAt, type PlayerRecord, type RunRecord, type StoredRound } from "./game.ts";
import { ANONYMOUS_NAME, MAX_LEAGUE_MEMBERS, type LadderStatus, type PlayerExport, type Store } from "./store.ts";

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
      `select c.round, c.title, c.rule, c.difficulty,
              coalesce(json_agg(json_build_object('canonical', a.canonical, 'aliases', a.aliases) order by a.id)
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
      })),
    };
  }

  /** Two statements: delete the old copy (cascades), then insert everything in one. */
  async putLadder(ladder: Ladder, status: LadderStatus): Promise<void> {
    await this.sql.query(`delete from ladder where date = $1::date`, [ladder.date]);
    const categories = ladder.categories.map(({ round, title, rule, difficulty }) => ({ round, title, rule, difficulty }));
    const answers = ladder.categories.flatMap((c) =>
      c.answers.map((a) => ({ round: c.round, canonical: a.canonical, aliases: a.aliases })),
    );
    await this.sql.query(
      `with l as (
         insert into ladder (date, status, published_at)
         values ($1::date, $2, case when $2 = 'published' then now() end) returning date
       ), c as (
         insert into category (ladder_date, round, title, rule, difficulty)
         select l.date, x.round, x.title, x.rule, x.difficulty
           from l, jsonb_to_recordset($3::jsonb) as x(round int, title text, rule text, difficulty int)
         returning id, round
       )
       insert into answer (category_id, canonical, aliases)
       select c.id, a.canonical, array(select jsonb_array_elements_text(a.aliases))
         from c join jsonb_to_recordset($4::jsonb) as a(round int, canonical text, aliases jsonb) on a.round = c.round`,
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

  async startRun(run: RunRecord) {
    // Upsert the player with the streak for this date, then insert the run if there is none.
    const rows = await this.sql.query(
      `with p as (
         insert into player (id, last_seen_date, last_played_date, streak, best_streak, created_at)
         values ($1::uuid, $2::date, $2::date, 1, 1, ${ts("$13")})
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
      ],
    );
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

  async leaderboard(date: string, limit: number, now: number, playerIds?: readonly string[]) {
    const params: unknown[] = [date, now, limit, ANONYMOUS_NAME];
    let filter = "";
    if (playerIds) {
      params.push(playerIds);
      filter = "and r.player_id = any($5::uuid[])";
    }
    const rows = await this.sql.query(
      `select rank() over (order by r.score desc)::int as rank, coalesce(p.display_name, $4) as name,
              r.score, r.current_round as round, r.status = 'perfect' as perfect
         from run r join player p on p.id = r.player_id
        where r.date = $1::date and not r.flagged and ${FINISHED("r", "$2")} ${filter}
        order by r.score desc, r.finished_at asc nulls last, r.id
        limit $3`,
      params,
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

  async setDisplayName(playerId: string, name: string | null, today: string) {
    await this.sql.query(
      `insert into player (id, last_seen_date, display_name) values ($1::uuid, $2::date, $3)
       on conflict (id) do update set display_name = excluded.display_name,
         last_seen_date = greatest(player.last_seen_date, excluded.last_seen_date)`,
      [playerId, today, name],
    );
  }

  async exportPlayer(playerId: string): Promise<PlayerExport | null> {
    const rows = await this.sql.query(
      `select json_build_object(
                'id', p.id, 'displayName', p.display_name, 'createdAt', p.created_at,
                'lastSeenDate', p.last_seen_date, 'lastPlayedDate', p.last_played_date,
                'streak', p.streak, 'bestStreak', p.best_streak, 'perfectDays', p.perfect_days) as player,
              (select coalesce(json_agg(json_build_object(
                  'date', r.date, 'status', r.status, 'roundReached', r.current_round, 'score', r.score,
                  'rounds', r.rounds, 'shareCode', r.share_code, 'startedAt', r.created_at,
                  'finishedAt', r.finished_at, 'flagged', r.flagged) order by r.date), '[]')
                 from run r where r.player_id = p.id) as runs,
              (select coalesce(json_agg(json_build_object(
                  'code', l.invite_code, 'name', l.name,
                  'members', (select count(*) from league_member m2 where m2.league_id = l.id)) order by l.name), '[]')
                 from league l join league_member m on m.league_id = l.id where m.player_id = p.id) as leagues
         from player p where p.id = $1::uuid`,
      [playerId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      player: row.player as Record<string, unknown>,
      runs: row.runs as Record<string, unknown>[],
      leagues: row.leagues as LeagueSummary[],
    };
  }

  async deletePlayer(playerId: string) {
    // Runs and league memberships cascade; leagues the player owned keep going without an owner.
    const rows = await this.sql.query(`delete from player where id = $1::uuid returning id`, [playerId]);
    return rows.length === 1;
  }

  async purgeInactive(cutoffDate: string) {
    const rows = await this.sql.query(
      `with d as (delete from player where last_seen_date < $1::date returning id)
       select count(*)::int as n from d`,
      [cutoffDate],
    );
    await this.sql.query(
      `delete from league l where not exists (select 1 from league_member m where m.league_id = l.id)`,
    );
    return Number(rows[0]!.n);
  }

  async createLeague(playerId: string, name: string, code: string, today: string) {
    await this.sql.query(
      `with p as (${UPSERT_PLAYER}),
       l as (insert into league (id, name, invite_code, owner_id) select $3::uuid, $4, $5, p.id from p returning id)
       insert into league_member (league_id, player_id) select l.id, $1::uuid from l`,
      [playerId, today, crypto.randomUUID(), name, code],
    );
    return { code, name, members: 1 };
  }

  async joinLeague(playerId: string, code: string, today: string) {
    const rows = await this.sql.query(
      `with l as (select id, name, invite_code from league where invite_code = $3),
       p as (${UPSERT_PLAYER}),
       cnt as (select count(*)::int as n,
                      bool_or(m.player_id = $1::uuid) as already
                 from league_member m where m.league_id = (select id from l)),
       ins as (
         insert into league_member (league_id, player_id)
         select l.id, p.id from l, p, cnt
          where not coalesce(cnt.already, false) and cnt.n < $4
         on conflict do nothing returning 1
       )
       select l.invite_code, l.name, cnt.n + (select count(*)::int from ins) as members,
              coalesce(cnt.already, false) or exists (select 1 from ins) as member
         from l, cnt`,
      [playerId, today, code, MAX_LEAGUE_MEMBERS],
    );
    const row = rows[0];
    if (!row || !row.member) return null;
    return { code: String(row.invite_code), name: String(row.name), members: Number(row.members) };
  }

  async leaveLeague(playerId: string, code: string) {
    const rows = await this.sql.query(
      `delete from league_member m using league l
        where m.league_id = l.id and l.invite_code = $2 and m.player_id = $1::uuid returning 1`,
      [playerId, code],
    );
    return rows.length === 1;
  }

  async listLeagues(playerId: string) {
    const rows = await this.sql.query(
      `select l.invite_code, l.name, (select count(*)::int from league_member m2 where m2.league_id = l.id) as members
         from league l join league_member m on m.league_id = l.id
        where m.player_id = $1::uuid order by l.name`,
      [playerId],
    );
    return rows.map((r) => ({ code: String(r.invite_code), name: String(r.name), members: Number(r.members) }));
  }

  async leagueMembers(code: string, playerId: string) {
    const rows = await this.sql.query(
      `select l.invite_code, l.name, array_agg(m.player_id::text) as ids
         from league l join league_member m on m.league_id = l.id
        where l.invite_code = $1
        group by l.id
       having bool_or(m.player_id = $2::uuid)`,
      [code, playerId],
    );
    const row = rows[0];
    if (!row) return null;
    const ids = row.ids as string[];
    return { league: { code: String(row.invite_code), name: String(row.name), members: ids.length }, memberIds: ids };
  }

  async leaguesOwnedCount(playerId: string) {
    const rows = await this.sql.query(`select count(*)::int as n from league where owner_id = $1::uuid`, [playerId]);
    return Number(rows[0]!.n);
  }
}

/** After this server time an active run counts as finished (exploded). */
function expiresAt(run: RunRecord): number {
  return run.status === "active" ? lastAcceptedAt(run) : (run.finishedAt ?? run.createdAt);
}
