import { describe, expect, it } from "vitest";
import { buildDeps, buildLimiter, ConfigError } from "../../src/server/config.ts";
import { MemoryRateLimiter, UpstashRateLimiter } from "../../src/server/ratelimit.ts";

const secret = "a".repeat(64);
const prod = {
  VERCEL_ENV: "production",
  DATABASE_URL: "postgres://user:pw@db.example/hp",
  IP_HASH_SECRET: secret,
  CRON_SECRET: secret,
  UPSTASH_REDIS_REST_URL: "https://redis.example",
  UPSTASH_REDIS_REST_TOKEN: "token",
};

describe("production configuration", () => {
  it("starts with every secret in place", () => {
    const deps = buildDeps(prod);
    expect(deps.limiter).toBeInstanceOf(UpstashRateLimiter);
    expect(deps.secureCookies).toBe(true);
  });

  it.each(["DATABASE_URL", "IP_HASH_SECRET", "CRON_SECRET", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"])(
    "refuses to start without %s",
    (key) => {
      expect(() => buildDeps({ ...prod, [key]: undefined })).toThrow(ConfigError);
    },
  );

  it("refuses short secrets and a plain-http Redis URL", () => {
    expect(() => buildDeps({ ...prod, IP_HASH_SECRET: "short" })).toThrow(ConfigError);
    expect(() => buildDeps({ ...prod, CRON_SECRET: "short" })).toThrow(ConfigError);
    expect(() => buildLimiter({ ...prod, UPSTASH_REDIS_REST_URL: "http://redis.example" })).toThrow(ConfigError);
  });

  it("never serves the sample ladder in production", () => {
    expect(() => buildDeps({ ...prod, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it("runs locally with no configuration at all", () => {
    expect(buildDeps({}).limiter).toBeInstanceOf(MemoryRateLimiter);
  });
});
