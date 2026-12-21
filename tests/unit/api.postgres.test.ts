import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrate, sqlFor } from "../../scripts/db.ts";
import { PgStore } from "../../src/server/pg-store.ts";
import { Api } from "./api-harness.ts";
import { apiSuite } from "./api.shared.ts";
import { ANSWERS, rawLadder } from "./helpers.ts";

const url = process.env.TEST_DATABASE_URL;

if (!url) {
  describe.skip("API (postgres store): set TEST_DATABASE_URL to run", () => {
    it("skipped", () => {});
  });
} else {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  let migrated = false;
  apiSuite("postgres store", async () => {
    const client = await pool.connect();
    try {
      if (!migrated) {
        await client.query("drop schema public cascade; create schema public;");
        await migrate(client as unknown as pg.Client);
        migrated = true;
      }
      await client.query("truncate ladder, category, answer, player, run restart identity cascade");
    } finally {
      client.release();
    }
    return new PgStore(sqlFor(pool));
  });

  /** What the privacy page promises, checked against the real tables. */
  describe("stored data (postgres)", () => {
    const store = new PgStore(sqlFor(pool));
    let api: Api;

    beforeAll(async () => {
      await pool.query("truncate ladder, category, answer, player, run restart identity cascade");
      await store.putLadder(rawLadder, "approved");
      api = new Api(store);
    });

    const columns = async (table: string) =>
      (await pool.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [table])).rows.map(
        (r) => r.column_name as string,
      );

    it("the download holds every column kept about a player", async () => {
      const c = api.client();
      await c.start();
      await api.at(c, 2000);
      await c.answer(1, ANSWERS[0]!);
      const { player, runs } = (await c.get("/api/me")).body.data;
      // A new column must be added here, to the download, to the privacy page and to docs/privacy/ropa.md.
      const playerKeys: Record<string, string> = {
        id: "id", display_name: "displayName", created_at: "createdAt", last_seen_date: "lastSeenDate",
        last_played_date: "lastPlayedDate", streak: "streak", best_streak: "bestStreak", perfect_days: "perfectDays",
      };
      const runKeys: Record<string, string> = {
        id: "id", date: "date", status: "status", current_round: "roundReached", round_started_at: "roundStartedAt",
        expires_at: "expiresAt", score: "score", rounds: "rounds", pending: "pendingSuggestion", attempts: "attemptsThisRound",
        last_request: "lastReply", share_code: "shareCode", flagged: "flagged", created_at: "startedAt",
        finished_at: "finishedAt", version: "timesSaved",
      };
      // run.player_id repeats player.id.
      expect((await columns("player")).sort()).toEqual(Object.keys(playerKeys).sort());
      expect((await columns("run")).filter((k) => k !== "player_id").sort()).toEqual(Object.keys(runKeys).sort());
      expect(Object.keys(player).sort()).toEqual(Object.values(playerKeys).sort());
      expect(Object.keys(runs[0]).sort()).toEqual(Object.values(runKeys).sort());
    });

    it("deleting leaves no trace of the player in any table", async () => {
      const c = api.client("198.51.100.9");
      const name = (await c.start()).body.displayName as string;
      const { player, runs } = (await c.get("/api/me")).body.data;
      const traces = async () => {
        const tables = (await pool.query("select tablename from pg_tables where schemaname = 'public'")).rows.map((r) => r.tablename as string);
        const found: string[] = [];
        for (const table of tables) {
          const { rows } = await pool.query(`select t::text as line from "${table}" t`);
          for (const { line } of rows) if ([player.id, name, runs[0].shareCode].some((v) => line.includes(v))) found.push(table);
        }
        return found.sort();
      };
      expect(await traces()).toEqual(["player", "run"]);
      await c.call("DELETE", "/api/me");
      expect(await traces()).toEqual([]);
    });

    it("no role but the owner can read or change the tables, even with full grants", async () => {
      const tables = (await pool.query("select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'")).rows;
      for (const t of tables) if (t.relname !== "schema_migrations") expect(t, t.relname).toMatchObject({ relrowsecurity: true });

      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("create role hp_outsider");
        // What Neon's Data API grants when it is switched on.
        await client.query("grant usage on schema public to hp_outsider; grant select, insert, update, delete on all tables in schema public to hp_outsider");
        expect(Number((await client.query("select count(*) as n from player")).rows[0].n)).toBeGreaterThan(0);
        await client.query("set local role hp_outsider");
        for (const t of ["player", "run", "ladder", "category", "answer"]) {
          expect((await client.query(`select * from ${t}`)).rows, t).toEqual([]);
          expect((await client.query(`delete from ${t}`)).rowCount, t).toBe(0);
        }
      } finally {
        await client.query("rollback");
        client.release();
      }
    });
  });

  afterAll(() => pool.end());
}
