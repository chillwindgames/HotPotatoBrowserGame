import { afterEach, describe, expect, it, vi } from "vitest";
import { log, redact } from "../../src/server/log.ts";
import { MemoryErrorCounter, UpstashErrorCounter } from "../../src/server/monitor.ts";
import { UpstashRateLimiter } from "../../src/server/ratelimit.ts";
import { MemoryStore } from "../../src/server/store.ts";
import { Api } from "./api-harness.ts";
import { rawLadder } from "./helpers.ts";

afterEach(() => vi.restoreAllMocks());
const silence = () => vi.spyOn(console, "error").mockImplementation(() => {});

async function liveApi(store = new MemoryStore()) {
  await store.putLadder(rawLadder, "published");
  return new Api(store);
}

describe("logs", () => {
  it("writes one JSON line with every string redacted", () => {
    const spy = silence();
    log("error", "test", { error: "player 2f1c9a3e-1b2c-4d5e-8f90-123456789abc at 203.0.113.7", n: 2 });
    expect(JSON.parse(spy.mock.calls[0]![0] as string)).toEqual({ level: "error", event: "test", error: "player <id> at <ip>", n: 2 });
  });

  it("removes connection strings and tokens", () => {
    const out = redact("connect postgres://user:hunter2@db.example/hp failed, Bearer abc.def-123");
    expect(out).not.toMatch(/hunter2|db\.example|abc\.def/);
  });

  it("logs a failed request without the player's challenge code, and counts it", async () => {
    const spy = silence();
    const api = await liveApi();
    api.store.challenge = async () => {
      throw new Error("boom");
    };
    const res = await api.client().get("/api/challenge/abcdefgh23");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("boom");
    const line = JSON.parse(spy.mock.calls[0]![0] as string);
    expect(line).toMatchObject({ event: "api_error", method: "GET", path: "/api/challenge/:code", error: "Error: boom" });
    expect(await api.deps.errors.recent()).toBe(1);
  });

  it("logs nothing for ordinary requests and player mistakes", async () => {
    const err = silence();
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const api = await liveApi();
    const c = api.client();
    await c.start();
    await c.get("/api/nope");
    expect(err).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
    expect(await api.deps.errors.recent()).toBe(0);
  });
});

describe("error counters", () => {
  it("forgets errors after the next 10-minute window", async () => {
    let now = 0;
    const c = new MemoryErrorCounter(() => now);
    await c.record();
    now = 10 * 60_000;
    expect(await c.recent()).toBe(1);
    now = 20 * 60_000;
    expect(await c.recent()).toBe(0);
  });

  it("keeps only an expiring number in Redis", async () => {
    const calls: string[][] = [];
    const fetchMock = (async (_url: string, init: RequestInit) => {
      const cmd = JSON.parse(init.body as string) as string[];
      calls.push(cmd);
      return new Response(JSON.stringify({ result: cmd[0] === "MGET" ? ["2", null] : 1 }));
    }) as unknown as typeof fetch;
    const c = new UpstashErrorCounter("https://redis.example", "t", fetchMock, () => 25 * 60_000);
    await c.record();
    expect(await c.recent()).toBe(2);
    expect(calls[0]!.slice(2)).toEqual(["1", "mon:err:2", "3600"]);
    expect(calls[1]).toEqual(["MGET", "mon:err:2", "mon:err:1"]);
  });

  it("never throws when Redis is down, and says the count is unknown", async () => {
    const down = (async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    const c = new UpstashErrorCounter("https://redis.example", "t", down);
    await c.record();
    expect(await c.recent()).toBeNull();
  });

  it("logs a Redis outage once a minute at most", async () => {
    const spy = silence();
    const l = new UpstashRateLimiter("u", "t", (async () => new Response("no", { status: 500 })) as unknown as typeof fetch);
    await l.hit("ans:p1", 5, 60);
    await l.hit("ans:p1", 5, 60);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).not.toContain("p1");
  });
});

describe("health checks", () => {
  it("answers GET and HEAD without touching the database", async () => {
    const api = await liveApi();
    const schedule = vi.spyOn(api.store, "schedule");
    const res = await api.client().get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, checks: { redis: "ok", errors: "ok" } });
    const head = await api.client().call("HEAD", "/api/health", undefined);
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("fails after several server errors and recovers", async () => {
    const api = await liveApi();
    for (let i = 0; i < 3; i++) await api.deps.errors.record();
    const res = await api.client().get("/api/health");
    expect(res.status).toBe(503);
    expect(res.body.checks.errors).toBe("high");
    api.time += 20 * 60_000;
    expect((await api.client().get("/api/health")).status).toBe(200);
  });

  it("fails when the error counter cannot be read", async () => {
    const api = await liveApi();
    api.deps.errors = { record: async () => {}, recent: async () => null };
    expect((await api.client().get("/api/health")).body.checks).toEqual({ redis: "down" });
  });

  it("reuses a good full result, so it cannot be used to load the database", async () => {
    const api = await liveApi(new MemoryStore());
    const schedule = vi.spyOn(api.store, "schedule").mockResolvedValue({ today: "published", daysAhead: 9 });
    for (let i = 0; i < 5; i++) expect((await api.client().get("/api/health/full")).status).toBe(200);
    expect(schedule).toHaveBeenCalledTimes(1);
  });

  it("reports an unreachable database without details", async () => {
    silence();
    const api = await liveApi();
    vi.spyOn(api.store, "schedule").mockRejectedValue(new Error("password authentication failed"));
    const res = await api.client().get("/api/health/full");
    expect(res.status).toBe(503);
    expect(res.body.checks.database).toBe("down");
    expect(JSON.stringify(res.body)).not.toContain("password");
  });
});
