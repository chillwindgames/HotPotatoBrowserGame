/**
 * The ladder loader (scripts/ladders.ts) against a real Postgres database.
 * Runs only when TEST_DATABASE_URL is set; that database is wiped.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { migrate, sqlFor } from "../../scripts/db.ts";
import { daysReadyAhead, loadLadders, planLadders, type LadderFile } from "../../scripts/ladders.ts";
import { sampleLadderData } from "../../src/server/config.ts";
import { validateLadder, type Ladder } from "../../src/server/content.ts";
import { PgStore, type Sql } from "../../src/server/pg-store.ts";
import { addDays } from "../../src/shared/dates.ts";
import { DATE, T0 } from "./helpers.ts";

const url = process.env.TEST_DATABASE_URL;

/**
 * A ladder that looks real to the loader: same answers as the sample, but no
 * "Sample" titles, and rules that do not list the answers.
 */
function realLadder(date: string, tweak: (l: ReturnType<typeof sampleLadderData>) => void = () => {}): LadderFile {
  const l = structuredClone(sampleLadderData());
  l.date = date;
  l.categories.forEach((c) => {
    c.title = `Test category ${c.round}`;
    c.rule = `Test rule ${c.round}.`;
  });
  tweak(l);
  return { name: `${date}.json`, data: l };
}

function parsed(file: LadderFile): Ladder {
  const result = validateLadder(file.data);
  if (!result.ok) throw new Error(result.errors.join("; "));
  return result.ladder;
}

if (!url) {
  describe.skip("ladder loader (postgres): set TEST_DATABASE_URL to run", () => {
    it("skipped", () => {});
  });
} else {
  describe("ladder loader (postgres)", () => {
    const client = new pg.Client({ connectionString: url });
    let sql: Sql;
    let store: PgStore;
    const status = async (date: string) =>
      (await client.query("select status from ladder where date = $1::date", [date])).rows[0]?.status ?? null;

    beforeAll(async () => {
      await client.connect();
      await client.query("drop schema public cascade; create schema public;");
      await migrate(client);
      sql = sqlFor(client);
      store = new PgStore(sql);
    });
    beforeEach(async () => {
      await client.query("truncate ladder, category, answer, player, run restart identity cascade");
    });
    afterAll(() => client.end());

    it("loads future ladders as approved, rejects included", async () => {
      const tomorrow = addDays(DATE, 1);
      const files = [
        realLadder(addDays(DATE, 2)),
        realLadder(tomorrow, (l) => ((l.categories[0] as { rejects?: string[] }).rejects = ["Plimmed"])),
      ];
      const result = await loadLadders(sql, files, T0);
      expect(result.errors).toEqual([]);
      expect(result.loaded).toEqual([tomorrow, addDays(DATE, 2)]);
      expect(await status(tomorrow)).toBe("approved");
      const stored = await store.getLadder(tomorrow);
      expect(stored!.categories[0]!.title).toBe("Test category 1");
      expect(stored!.categories[0]!.rejects).toEqual(["Plimmed"]);
      // Stored exactly as written, answer order included (the end-of-run reveal uses it).
      expect(stored).toEqual(parsed(files[1]!));
      expect(await store.getLadder(addDays(DATE, 2))).toEqual(parsed(files[0]!));
    });

    it("writes nothing when any file is invalid", async () => {
      const bad = realLadder(addDays(DATE, 2), (l) => l.categories.pop());
      const result = await loadLadders(sql, [realLadder(addDays(DATE, 1)), bad], T0);
      expect(result.loaded).toEqual([]);
      expect(result.errors.join()).toMatch(/2026-12-23\.json: categories/);
      expect(await status(addDays(DATE, 1))).toBeNull();
    });

    it("refuses sample ladders and two files for the same day", async () => {
      const sample = { name: "sample.json", data: { ...sampleLadderData(), date: addDays(DATE, 1) } };
      const sampleResult = await loadLadders(sql, [sample], T0);
      expect(sampleResult.errors.join()).toMatch(/sample ladder/);
      const twin = { ...realLadder(addDays(DATE, 1)), name: "copy.json" };
      const twinResult = await loadLadders(sql, [realLadder(addDays(DATE, 1)), twin], T0);
      expect(twinResult.errors.join()).toMatch(/copy\.json: 2026-12-22\.json is also for 2026-12-22/);
      expect(await status(addDays(DATE, 1))).toBeNull();
    });

    it("never touches past, published or live ladders", async () => {
      const yesterday = addDays(DATE, -1);
      await store.putLadder(parsed(realLadder(DATE)), "approved");
      const result = await loadLadders(
        sql,
        [
          realLadder(yesterday),
          realLadder(DATE, (l) => {
            l.categories[0]!.title = "Changed";
            l.categories[0]!.answers.pop();
          }),
          realLadder(addDays(DATE, 1)),
        ],
        T0,
      );
      expect(result.errors).toEqual([]);
      expect(result.skipped).toEqual([
        { date: yesterday, reason: "in the past" },
        { date: DATE, reason: "today's ladder is already live, and its answers cannot change on the day" },
      ]);
      expect(result.loaded).toEqual([addDays(DATE, 1)]);
      expect(result.retexted).toEqual([]);
      expect(await store.getLadder(DATE)).toEqual(parsed(realLadder(DATE)));
      expect(await status(yesterday)).toBeNull();

      await store.publishLadders(addDays(DATE, 1));
      const again = await planLadders(sql, [realLadder(addDays(DATE, 1))], T0);
      expect(again.skipped).toEqual([{ date: addDays(DATE, 1), reason: "already published" }]);
      expect(again.load).toEqual([]);
    });

    it("updates only the titles and rules of today's live ladder, published or not", async () => {
      const answerIds = async () =>
        (await client.query("select a.id from answer a join category c on c.id = a.category_id where c.ladder_date = $1::date order by a.id", [DATE])).rows;
      await store.putLadder(parsed(realLadder(DATE)), "approved");
      const before = await answerIds();
      const fixed = realLadder(DATE, (l) => {
        l.categories[0]!.title = "Fixed title";
        l.categories[8]!.rule = "Fixed rule.";
      });

      const plan = await planLadders(sql, [fixed], T0);
      expect(plan.retext.map((l) => l.date)).toEqual([DATE]);
      expect((await store.getLadder(DATE))!.categories[0]!.title).toBe("Test category 1");

      const result = await loadLadders(sql, [fixed], T0);
      expect(result.errors).toEqual([]);
      expect(result.retexted).toEqual([DATE]);
      expect(result.loaded).toEqual([]);
      expect(await store.getLadder(DATE)).toEqual(parsed(fixed));
      expect(await answerIds()).toEqual(before);
      expect(await status(DATE)).toBe("approved");

      await store.publishLadders(DATE);
      const again = realLadder(DATE, (l) => (l.categories[0]!.rule = "Fixed again."));
      expect((await loadLadders(sql, [again], T0)).retexted).toEqual([DATE]);
      expect((await store.getLadder(DATE))!.categories[0]!.rule).toBe("Fixed again.");
      expect(await status(DATE)).toBe("published");

      const same = await loadLadders(sql, [again], T0);
      expect(same.retexted).toEqual([]);
      expect(same.skipped).toEqual([{ date: DATE, reason: "today's ladder is already live" }]);
    });

    it("fills a missing ladder for today", async () => {
      const result = await loadLadders(sql, [realLadder(DATE)], T0);
      expect(result.loaded).toEqual([DATE]);
      expect(await status(DATE)).toBe("approved");
    });

    it("replaces an approved future ladder when its file is edited", async () => {
      const day = addDays(DATE, 3);
      await loadLadders(sql, [realLadder(day)], T0);
      await loadLadders(sql, [realLadder(day, (l) => (l.categories[9]!.title = "Edited"))], T0);
      expect((await store.getLadder(day))!.categories[9]!.title).toBe("Edited");
      expect((await client.query("select count(*)::int as n from category where ladder_date = $1::date", [day])).rows[0].n).toBe(10);
    });

    it("rolls everything back if the database fails part-way", async () => {
      let inserts = 0;
      const flaky: Sql = {
        query: async (text, params) => {
          if (/insert into ladder/.test(text) && ++inserts === 2) throw new Error("connection lost");
          return sql.query(text, params);
        },
      };
      await expect(loadLadders(flaky, [realLadder(addDays(DATE, 1)), realLadder(addDays(DATE, 2))], T0)).rejects.toThrow(
        "connection lost",
      );
      expect(await status(addDays(DATE, 1))).toBeNull();
      expect(await status(addDays(DATE, 2))).toBeNull();
    });

    it("with prune, removes approved future days that no longer have a file, and nothing else", async () => {
      const yesterday = addDays(DATE, -1);
      await store.putLadder(parsed(realLadder(yesterday)), "published");
      await store.putLadder(parsed(realLadder(DATE)), "approved");
      await loadLadders(sql, [1, 2, 3, 4].map((d) => realLadder(addDays(DATE, d))), T0);
      await store.publishLadders(DATE);
      // The files moved: days 1 and 2 stay, days 3 and 4 have no file any more, day 5 is new.
      const files = [1, 2, 5].map((d) => realLadder(addDays(DATE, d)));

      const plain = await planLadders(sql, files, T0);
      expect(plain.remove).toEqual([]);
      const dry = await planLadders(sql, files, T0, { prune: true });
      expect(dry.remove).toEqual([addDays(DATE, 3), addDays(DATE, 4)]);
      expect(await status(addDays(DATE, 3))).toBe("approved");

      const result = await loadLadders(sql, files, T0, { prune: true });
      expect(result.loaded).toEqual([1, 2, 5].map((d) => addDays(DATE, d)));
      expect(result.remove).toEqual([addDays(DATE, 3), addDays(DATE, 4)]);
      expect(await status(addDays(DATE, 3))).toBeNull();
      expect(await status(addDays(DATE, 4))).toBeNull();
      expect(await status(addDays(DATE, 5))).toBe("approved");
      // Past and live days are never removed, even without a file.
      expect(await status(yesterday)).toBe("published");
      expect(await status(DATE)).toBe("published");
    });

    it("does not prune when any file is invalid", async () => {
      await loadLadders(sql, [realLadder(addDays(DATE, 1)), realLadder(addDays(DATE, 2))], T0);
      const bad = realLadder(addDays(DATE, 3), (l) => l.categories.pop());
      const result = await loadLadders(sql, [bad], T0, { prune: true });
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.remove).toEqual([]);
      expect(await status(addDays(DATE, 1))).toBe("approved");
      expect(await status(addDays(DATE, 2))).toBe("approved");
    });

    it("counts the days ready ahead without gaps", async () => {
      expect(await daysReadyAhead(sql, T0)).toBe(0);
      await loadLadders(sql, [1, 2, 3, 5].map((d) => realLadder(addDays(DATE, d))), T0);
      expect(await daysReadyAhead(sql, T0)).toBe(3);
    });
  });
}
