/**
 * Fixed-window rate limiting. Production uses Upstash Redis over its REST API
 * with one command per check (an EVAL of INCR + EXPIRE). Without Redis (local
 * development, or while Redis is unreachable), each server instance keeps its own
 * counters in memory. Production refuses to start without Redis (see config.ts).
 */
import { describeError, log } from "./log.ts";

export interface RateLimiter {
  /** Counts a hit; returns false if `key` is over `max` hits in the current window. */
  hit(key: string, max: number, windowSec: number): Promise<boolean>;
}

export class MemoryRateLimiter implements RateLimiter {
  private counts = new Map<string, { n: number; resetAt: number }>();
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  async hit(key: string, max: number, windowSec: number): Promise<boolean> {
    const now = this.now();
    if (this.counts.size > 50_000) {
      for (const [k, v] of this.counts) if (v.resetAt <= now) this.counts.delete(k);
    }
    const cur = this.counts.get(key);
    if (!cur || cur.resetAt <= now) {
      this.counts.set(key, { n: 1, resetAt: now + windowSec * 1000 });
      return true;
    }
    cur.n += 1;
    return cur.n <= max;
  }
}

/** Counts a hit on KEYS[1], which expires ARGV[1] seconds after the first one. */
export const SCRIPT_COUNT = "local c = redis.call('INCR', KEYS[1]) if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return c";

/** One command over Upstash's REST API. Throws if Redis is slow, unreachable or refuses. */
export async function redisCommand(fetchImpl: typeof fetch, url: string, token: string, command: string[]): Promise<unknown> {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(800),
  });
  if (!res.ok) throw new Error(`Redis answered ${res.status}`);
  return ((await res.json()) as { result?: unknown }).result;
}

const FALLBACK_LOG_EVERY_MS = 60_000;

export class UpstashRateLimiter implements RateLimiter {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  /** Used while Redis is unreachable, so limits never switch off completely. */
  private readonly fallback: RateLimiter;
  private loggedAt = 0;
  constructor(url: string, token: string, fetchImpl: typeof fetch = fetch, fallback: RateLimiter = new MemoryRateLimiter()) {
    this.url = url;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.fallback = fallback;
  }

  async hit(key: string, max: number, windowSec: number): Promise<boolean> {
    try {
      const count = await redisCommand(this.fetchImpl, this.url, this.token, ["EVAL", SCRIPT_COUNT, "1", `rl:${key}`, String(windowSec)]);
      if (typeof count !== "number") throw new Error("Redis sent no count");
      return count <= max;
    } catch (e) {
      // A Redis outage must not stop people playing (README section 13), but limits
      // must not switch off either: each server instance enforces them on its own meanwhile.
      this.logFallback(e);
      return this.fallback.hit(key, max, windowSec);
    }
  }

  /** At most once a minute per instance, so an outage does not flood the logs. */
  private logFallback(e: unknown): void {
    const now = Date.now();
    if (now - this.loggedAt < FALLBACK_LOG_EVERY_MS) return;
    this.loggedAt = now;
    log("error", "redis_unreachable", { error: describeError(e) });
  }
}
