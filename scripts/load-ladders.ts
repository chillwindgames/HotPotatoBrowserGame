/**
 * Loads ladder files into the database as approved (README section 14).
 *
 * Usage: DATABASE_URL=... npm run content:load -- [--dry-run] [--prune] ladders/*.json
 *
 * --dry-run checks everything against the database and prints the plan
 * without writing. --prune treats the files as the whole schedule and deletes
 * approved future ladders that no longer have a file. The database must have
 * every migration applied first.
 */
import { readdirSync, readFileSync } from "node:fs";
import { clientFor, MIGRATIONS_DIR, requireDatabaseUrl, sqlFor } from "./db.ts";
import { daysReadyAhead, loadLadders, planLadders, type LadderFile } from "./ladders.ts";
import { addDays, gameDate } from "../src/shared/dates.ts";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const prune = args.includes("--prune");
const paths = args.filter((a) => a !== "--dry-run" && a !== "--prune");
if (paths.length === 0) {
  console.error("Usage: DATABASE_URL=... npm run content:load -- [--dry-run] [--prune] <ladder.json> [...]");
  process.exit(2);
}

const files: LadderFile[] = [];
for (const path of paths) {
  try {
    files.push({ name: path, data: JSON.parse(readFileSync(path, "utf8")) });
  } catch (e) {
    console.error(`${path}: cannot read JSON (${(e as Error).message})`);
    process.exit(1);
  }
}

const client = clientFor(requireDatabaseUrl());
await client.connect();
try {
  const sql = sqlFor(client);
  const wanted = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"));
  const applied = new Set(
    (await client.query("select version from schema_migrations").catch(() => ({ rows: [] }))).rows.map(
      (r: { version: string }) => r.version,
    ),
  );
  const missing = wanted.filter((f) => !applied.has(f));
  if (missing.length > 0) {
    console.error(`The database is missing migrations (${missing.join(", ")}). Run npm run db:migrate first.`);
    process.exit(1);
  }

  const now = Date.now();
  const result = dryRun
    ? { ...(await planLadders(sql, files, now, { prune })), loaded: [] as string[], retexted: [] as string[] }
    : await loadLadders(sql, files, now, { prune });
  for (const s of result.skipped) console.log(`${s.date}: skipped (${s.reason})`);
  if (result.errors.length > 0) {
    for (const e of result.errors) console.error(e);
    console.error("Nothing was loaded.");
    process.exit(1);
  }
  if (dryRun) {
    console.log(`Dry run: would load ${result.load.map((l) => l.date).join(", ") || "nothing"}.`);
    if (result.retext.length) console.log(`Dry run: would update titles and rules of today's live ladder (${result.retext.map((l) => l.date).join(", ")}).`);
    if (result.remove.length) console.log(`Dry run: would remove (no file any more): ${result.remove.join(", ")}.`);
  } else {
    console.log(result.loaded.length ? `Loaded as approved: ${result.loaded.join(", ")}` : "Nothing new to load.");
    if (result.retexted.length) console.log(`Updated titles and rules of today's live ladder (${result.retexted.join(", ")}). Answers are unchanged.`);
    if (result.remove.length) console.log(`Removed (no file any more): ${result.remove.join(", ")}`);
  }
  const ahead = await daysReadyAhead(sql, now);
  console.log(`Days ready after today: ${ahead}. The first day without a ladder is ${addDays(gameDate(now), ahead + 1)}.`);
  if (ahead < 7) console.warn(`Warning: fewer than 7 days are ready ahead. Approve more ladders soon.`);
} finally {
  await client.end();
}
