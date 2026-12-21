import { afterAll, describe, it } from "vitest";
import pg from "pg";
import { migrate, sqlFor } from "../../scripts/db.ts";
import { PgStore } from "../../src/server/pg-store.ts";
import { apiSuite } from "./api.shared.ts";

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
      await client.query("truncate ladder, category, answer, player, run, league, league_member restart identity cascade");
    } finally {
      client.release();
    }
    return new PgStore(sqlFor(pool));
  });
  afterAll(() => pool.end());
}
