/**
 * Counts server errors, so the health check can tell when players are hitting
 * them. Only a number per 10 minutes is kept, for an hour: nothing about who
 * was playing, or what they sent.
 */
import { SCRIPT_COUNT, redisCommand } from "./ratelimit.ts";

export interface ErrorCounter {
  record(): Promise<void>;
  /** Errors in the current and the previous 10-minute window; null if the counter cannot be read. */
  recent(): Promise<number | null>;
}

const BUCKET_MS = 10 * 60_000;
const KEEP_SEC = 3600;
const bucket = (now: number) => Math.floor(now / BUCKET_MS);

/** Development and tests. */
export class MemoryErrorCounter implements ErrorCounter {
  private counts = new Map<number, number>();
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }
  async record(): Promise<void> {
    const b = bucket(this.now());
    this.counts.set(b, (this.counts.get(b) ?? 0) + 1);
    for (const k of this.counts.keys()) if (k < b - 1) this.counts.delete(k);
  }
  async recent(): Promise<number> {
    const b = bucket(this.now());
    return (this.counts.get(b) ?? 0) + (this.counts.get(b - 1) ?? 0);
  }
}

export class UpstashErrorCounter implements ErrorCounter {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  constructor(url: string, token: string, fetchImpl: typeof fetch = fetch, now: () => number = Date.now) {
    this.url = url;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.now = now;
  }

  async record(): Promise<void> {
    try {
      await redisCommand(this.fetchImpl, this.url, this.token, [
        "EVAL", SCRIPT_COUNT, "1", `mon:err:${bucket(this.now())}`, String(KEEP_SEC),
      ]);
    } catch {
      // Counting must never make an error worse; an unreachable Redis fails the health check by itself.
    }
  }

  async recent(): Promise<number | null> {
    const b = bucket(this.now());
    try {
      const result = await redisCommand(this.fetchImpl, this.url, this.token, ["MGET", `mon:err:${b}`, `mon:err:${b - 1}`]);
      if (!Array.isArray(result)) return null;
      return result.reduce((sum: number, v) => sum + (Number(v) || 0), 0);
    } catch {
      return null;
    }
  }
}
