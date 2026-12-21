/**
 * Fixed-window rate limiting. Production uses Upstash Redis over its REST API
 * with one command per check (an EVAL of INCR + EXPIRE). Without Redis, each
 * server instance keeps its own counters in memory, which is weaker but free.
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
  constructor(url: string, token: string, fetchImpl: typeof fetch = fetch) {
    this.url = url;
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  async hit(key: string, max: number, windowSec: number): Promise<boolean> {
    try {
      const res = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(["EVAL", SCRIPT, "1", `rl:${key}`, String(windowSec)]),
        signal: AbortSignal.timeout(800),
      });
      if (!res.ok) return true;
      const data = (await res.json()) as { result?: number };
      return typeof data.result !== "number" || data.result <= max;
    } catch {
      // Fail open: a Redis outage must not stop people playing (README section 13).
      return true;
    }
  }
}
