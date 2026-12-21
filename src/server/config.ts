/**
 * Builds the API's dependencies from environment variables. Secrets come only
 * from the environment (Vercel project settings), never from the repository.
 */
import { neon } from "@neondatabase/serverless";
import sampleLadder from "../../content/sample/sample-ladder.json" with { type: "json" };
import { validateLadder } from "./content.ts";
import type { Deps } from "./http.ts";
import { PgStore, type Sql } from "./pg-store.ts";
import { MemoryErrorCounter, UpstashErrorCounter, type ErrorCounter } from "./monitor.ts";
import { MemoryRateLimiter, UpstashRateLimiter, type RateLimiter } from "./ratelimit.ts";
import { MemoryStore, type Store } from "./store.ts";

export type Env = Record<string, string | undefined>;

export class ConfigError extends Error {}

/** The fake development ladder, validated. Served only when no database is configured outside production. */
export function sampleLadderData() {
  const result = validateLadder(sampleLadder);
  if (!result.ok) throw new ConfigError(`sample ladder invalid: ${result.errors.join("; ")}`);
  return result.ladder;
}

export function isProduction(env: Env): boolean {
  return env.VERCEL_ENV === "production";
}

export function neonSql(url: string): Sql {
  const sql = neon(url);
  return { query: (text, params) => sql.query(text, params ?? []) as Promise<Record<string, unknown>[]> };
}

export function buildStore(env: Env): Store {
  if (env.DATABASE_URL) return new PgStore(neonSql(env.DATABASE_URL));
  if (isProduction(env)) throw new ConfigError("DATABASE_URL is required in production");
  return new MemoryStore(sampleLadderData());
}

function redisConfig(env: Env): { url: string; token: string } | null {
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  if (!url.startsWith("https://")) throw new ConfigError("The Redis REST URL must use https");
  return { url, token };
}

export function buildErrorCounter(env: Env): ErrorCounter {
  const redis = redisConfig(env);
  return redis ? new UpstashErrorCounter(redis.url, redis.token) : new MemoryErrorCounter();
}

export function buildLimiter(env: Env): RateLimiter {
  const redis = redisConfig(env);
  if (redis) return new UpstashRateLimiter(redis.url, redis.token);
  // Per-instance limits are too weak for the public game: many instances, each counting alone.
  if (isProduction(env)) throw new ConfigError("Upstash Redis (UPSTASH_REDIS_REST_URL and _TOKEN) is required in production");
  return new MemoryRateLimiter();
}

/** Secrets must be long random strings (openssl rand -hex 32 gives 64 characters). */
const MIN_SECRET_LENGTH = 32;

export function buildDeps(env: Env, overrides: Partial<Deps> = {}): Deps {
  const salt = env.IP_HASH_SECRET;
  if (isProduction(env)) {
    if (!salt || salt.length < MIN_SECRET_LENGTH) throw new ConfigError("IP_HASH_SECRET (at least 32 characters) is required in production");
    if (!env.CRON_SECRET || env.CRON_SECRET.length < MIN_SECRET_LENGTH) {
      throw new ConfigError("CRON_SECRET (at least 32 characters) is required in production");
    }
  }
  return {
    store: buildStore(env),
    limiter: buildLimiter(env),
    errors: buildErrorCounter(env),
    now: Date.now,
    ipSalt: salt ?? "development-only-salt",
    cronSecret: env.CRON_SECRET ?? null,
    secureCookies: true,
    contactEmail: env.CONTACT_EMAIL ?? null,
    ...overrides,
  };
}
