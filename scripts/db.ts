/** Shared helpers for the database scripts. They use `pg` over TCP (Neon supports it with TLS). */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import type { Sql } from "../src/server/pg-store.ts";

export const MIGRATIONS_DIR = join(import.meta.dirname, "..", "db", "migrations");

export function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("Set DATABASE_URL (for Neon, use the direct, non-pooled connection string for migrations).");
    process.exit(1);
  }
  return url;
}

export function clientFor(url: string): pg.Client {
  return new pg.Client({ connectionString: url });
}

export function sqlFor(client: pg.Client | pg.Pool): Sql {
  return { query: async (text, params) => (await client.query(text, params as unknown[])).rows };
}

/** Applies every migration not yet recorded, each in its own transaction. Returns the names applied. */
export async function migrate(client: pg.Client): Promise<string[]> {
  await client.query(
    "create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await client.query("select version from schema_migrations")).rows.map((r) => r.version as string));
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    await client.query("begin");
    try {
      await client.query(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
      await client.query("insert into schema_migrations (version) values ($1)", [file]);
      await client.query("commit");
      applied.push(file);
    } catch (e) {
      await client.query("rollback");
      throw e;
    }
  }
  return applied;
}
