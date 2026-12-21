/**
 * Loads the FAKE sample ladder for a range of dates into a development or
 * preview database. Refuses to run against production.
 *
 * Usage: DATABASE_URL=... npm run db:seed-sample -- [startDate] [days]
 */
import { addDays, gameDate } from "../src/shared/dates.ts";
import { sampleLadderData } from "../src/server/config.ts";
import { PgStore } from "../src/server/pg-store.ts";
import { clientFor, requireDatabaseUrl, sqlFor } from "./db.ts";

if (process.env.VERCEL_ENV === "production" || process.env.HP_ENV === "production") {
  console.error("Refusing to load the sample ladder into production.");
  process.exit(1);
}
const start = process.argv[2] ?? gameDate(Date.now());
const days = Number(process.argv[3] ?? "14");
const client = clientFor(requireDatabaseUrl());
await client.connect();
try {
  const store = new PgStore(sqlFor(client));
  const sample = sampleLadderData();
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    await store.putLadder({ ...sample, date }, "approved");
  }
  console.log(`Loaded the sample ladder for ${days} days from ${start}.`);
} finally {
  await client.end();
}
