/**
 * Loads real ladders into the database as approved (README section 14).
 * The private content repository's workflow runs this after a ladder pull
 * request is merged; it can also be run by hand with `npm run content:load`.
 *
 * Rules:
 * - Every file is validated first, and nothing is written unless all pass.
 * - Sample ladders are refused, and two files may not share a date.
 * - A ladder for a past day is left alone and reported as skipped.
 * - Today's ladder, once live, keeps its answers: players may already have
 *   played it. If only titles or rules changed (to fix a typo, or a rule that
 *   gives an answer away), those are updated in place; answers, aliases,
 *   rejects and difficulty never change on the day.
 * - A future ladder is written as approved, replacing any earlier copy, so
 *   an edited file simply loads again.
 * - With `prune`, the files are the whole schedule: an approved ladder for a
 *   future day that no longer has a file (because files were renamed to new
 *   dates, or removed) is deleted. Today's and published ladders never are.
 */
import { gameDate } from "../src/shared/dates.ts";
import { isSampleLadder, validateLadder, type Ladder } from "../src/server/content.ts";
import { PgStore, type Sql } from "../src/server/pg-store.ts";

export interface LadderFile {
  name: string;
  data: unknown;
}

export interface LadderPlan {
  /** Ladders to write, in date order. */
  load: Ladder[];
  /** Today's live ladder when only titles or rules changed: those are updated in place. */
  retext: Ladder[];
  /** Dates left alone, with the reason. */
  skipped: { date: string; reason: string }[];
  /** Approved future ladders with no file any more, deleted when pruning. */
  remove: string[];
  /** Problems that stop the whole load. */
  errors: string[];
}

/** Works out what loading these files would do, without writing anything. */
export async function planLadders(
  sql: Sql,
  files: LadderFile[],
  now: number,
  options: { prune?: boolean } = {},
): Promise<LadderPlan> {
  const errors: string[] = [];
  const valid: Ladder[] = [];
  const seen = new Map<string, string>();
  for (const { name, data } of files) {
    const result = validateLadder(data);
    if (!result.ok) {
      for (const e of result.errors) errors.push(`${name}: ${e}`);
      continue;
    }
    const l = result.ladder;
    if (isSampleLadder(l)) {
      errors.push(`${name}: this is a sample ladder; only real ladders may be loaded`);
      continue;
    }
    const other = seen.get(l.date);
    if (other !== undefined) {
      errors.push(`${name}: ${other} is also for ${l.date}`);
      continue;
    }
    seen.set(l.date, name);
    valid.push(l);
  }

  const today = gameDate(now);
  const existing = new Map<string, string>();
  if (valid.length > 0) {
    const rows = await sql.query(
      `select to_char(date, 'YYYY-MM-DD') as date, status from ladder where date = any($1::date[])`,
      [valid.map((l) => l.date)],
    );
    for (const r of rows) existing.set(String(r.date), String(r.status));
  }

  const load: Ladder[] = [];
  const retext: Ladder[] = [];
  const skipped: LadderPlan["skipped"] = [];
  for (const l of valid.sort((a, b) => a.date.localeCompare(b.date))) {
    const status = existing.get(l.date);
    if (l.date < today) skipped.push({ date: l.date, reason: "in the past" });
    else if (l.date === today && status !== undefined) {
      const live = await new PgStore(sql).getLadder(today);
      if (!live || !sameAnswers(live, l)) {
        skipped.push({ date: l.date, reason: "today's ladder is already live, and its answers cannot change on the day" });
      } else if (sameText(live, l)) {
        skipped.push({ date: l.date, reason: "today's ladder is already live" });
      } else retext.push(l);
    } else if (status === "published") skipped.push({ date: l.date, reason: "already published" });
    else load.push(l);
  }

  let remove: string[] = [];
  if (options.prune && errors.length === 0) {
    const rows = await sql.query(
      `select to_char(date, 'YYYY-MM-DD') as date from ladder
        where status = 'approved' and date > $1::date and not (date = any($2::date[]))
        order by date`,
      [today, valid.map((l) => l.date)],
    );
    remove = rows.map((r) => String(r.date));
  }
  return { load, retext, skipped, remove, errors };
}

/** Same rounds, difficulty, answers (in order, with aliases) and rejects. */
function sameAnswers(a: Ladder, b: Ladder): boolean {
  const key = (l: Ladder) =>
    JSON.stringify(
      l.categories.map((c) => [c.round, c.difficulty, c.answers.map((x) => [x.canonical, x.aliases]), c.rejects]),
    );
  return key(a) === key(b);
}

function sameText(a: Ladder, b: Ladder): boolean {
  const key = (l: Ladder) => JSON.stringify(l.categories.map((c) => [c.title, c.rule]));
  return key(a) === key(b);
}

/**
 * Validates and loads ladders as approved, all or nothing. `sql` must be a
 * single connection (a pg Client, not a Pool) so the transaction holds.
 */
export async function loadLadders(
  sql: Sql,
  files: LadderFile[],
  now: number,
  options: { prune?: boolean } = {},
): Promise<LadderPlan & { loaded: string[]; retexted: string[] }> {
  const plan = await planLadders(sql, files, now, options);
  const nothingToDo = plan.load.length === 0 && plan.retext.length === 0 && plan.remove.length === 0;
  if (plan.errors.length > 0 || nothingToDo) return { ...plan, loaded: [], retexted: [] };
  await sql.query("begin");
  try {
    if (plan.remove.length > 0) {
      // The same guards again, inside the transaction: only approved, future days.
      await sql.query(`delete from ladder where status = 'approved' and date > $1::date and date = any($2::date[])`, [
        gameDate(now),
        plan.remove,
      ]);
    }
    for (const l of plan.retext) {
      for (const c of l.categories) {
        await sql.query(`update category set title = $3, rule = $4 where ladder_date = $1::date and round = $2`, [
          l.date,
          c.round,
          c.title,
          c.rule,
        ]);
      }
    }
    const store = new PgStore(sql);
    for (const l of plan.load) await store.putLadder(l, "approved");
    await sql.query("commit");
  } catch (e) {
    await sql.query("rollback");
    throw e;
  }
  return { ...plan, loaded: plan.load.map((l) => l.date), retexted: plan.retext.map((l) => l.date) };
}

/** Days after today that already have a ladder ready to play, counted without gaps. */
export async function daysReadyAhead(sql: Sql, now: number): Promise<number> {
  const today = gameDate(now);
  const rows = await sql.query(
    `select to_char(date, 'YYYY-MM-DD') as date from ladder
      where date > $1::date and status in ('approved', 'published') order by date`,
    [today],
  );
  let expected = new Date(`${today}T00:00:00Z`);
  let count = 0;
  for (const r of rows) {
    expected = new Date(expected.getTime() + 86_400_000);
    if (String(r.date) !== expected.toISOString().slice(0, 10)) break;
    count++;
  }
  return count;
}
