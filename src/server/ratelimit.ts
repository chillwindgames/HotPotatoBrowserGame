/**
 * Fixed-window rate limiting. Production uses Upstash Redis over its REST API
 * with one command per check (an EVAL of INCR + EXPIRE). Without Redis (local
 * development, or while Redis is unreachable), each server instance keeps its own
 * counters in memory. Production refuses to start without Redis (see config.ts).
 */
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

const SCRIPT = "local c = redis.call('INCR', KEYS[1]) if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return c";

export class UpstashRateLimiter implements RateLimiter {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  /** Used while Redis is unreachable, so limits never switch off completely. */
  private readonly fallback: RateLimiter;
  constructor(url: string, token: string, fetchImpl: typeof fetch = fetch, fallback: RateLimiter = new MemoryRateLimiter()) {
    this.url = url;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.fallback = fallback;
  }

  async hit(key: string, max: number, windowSec: number): Promise<boolean> {
    try {
      const res = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(["EVAL", SCRIPT, "1", `rl:${key}`, String(windowSec)]),
        signal: AbortSignal.timeout(800),
      });
      if (!res.ok) return this.fallback.hit(key, max, windowSec);
      const data = (await res.json()) as { result?: number };
      if (typeof data.result !== "number") return this.fallback.hit(key, max, windowSec);
      return data.result <= max;
    } catch {
      // A Redis outage must not stop people playing (README section 13), but limits
      // must not switch off either: each server instance enforces them on its own meanwhile.
      return this.fallback.hit(key, max, windowSec);
    }
  }
}
