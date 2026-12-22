/**
 * The API test suite. It runs once against the in-memory store and once
 * against a real Postgres database (when TEST_DATABASE_URL is set).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Store } from "../../src/server/store.ts";
import { FIRST_ROUND_DELAY_MS, FUSE_MS, NETWORK_GRACE_MS, roundPoints, SCORING_V1 } from "../../src/shared/rules.ts";
import { Api, Client, ORIGIN } from "./api-harness.ts";
import { ANSWERS, DATE, ladder, rawLadder, T0 } from "./helpers.ts";

async function play(api: Api, c: Client, rounds: number, delay = 2000) {
  for (let r = 1; r <= rounds; r++) {
    await api.at(c, delay);
    const res = await c.answer(r, ANSWERS[r - 1]!);
    expect(res.body.outcome).toBe("correct");
  }
}

async function explode(api: Api, c: Client) {
  await api.at(c, FUSE_MS + NETWORK_GRACE_MS + 10);
  return c.get("/api/run/state");
}

export function apiSuite(name: string, makeStore: () => Promise<Store>) {
  describe(`API (${name})`, () => {
    let api: Api;
    let store: Store;

    beforeEach(async () => {
      store = await makeStore();
      await store.putLadder(rawLadder, "approved");
      api = new Api(store);
    });

    describe("starting", () => {
      it("returns no run before the player starts", async () => {
        const res = await api.client().get("/api/run/state");
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ date: DATE, puzzle: 1, run: null });
        expect(res.headers.get("cache-control")).toBe("no-store");
      });

      it("creates a player cookie and a run with round 1 only", async () => {
        const c = api.client();
        const res = await c.start();
        expect(res.status).toBe(201);
        const cookie = res.headers.get("set-cookie")!;
        expect(cookie).toMatch(/^__Host-hp_pid=[0-9a-f-]{36}; Path=\/; Max-Age=34560000; HttpOnly; SameSite=Lax; Secure$/);
        expect(res.body.run.current).toMatchObject({ round: 1, title: ladder.categories[0]!.title });
        // The rule is an editor's note: players only ever get the title.
        expect(res.body.run.current).not.toHaveProperty("rule");
        expect(res.body.run.current.startsAt).toBe(T0 + FIRST_ROUND_DELAY_MS);
        const text = JSON.stringify(res.body);
        for (const cat of ladder.categories) for (const a of cat.answers) expect(text).not.toContain(a.canonical);
        for (const cat of ladder.categories.slice(1)) expect(text).not.toContain(cat.title);
      });

      it("allows one run per day: starting again resumes the same run", async () => {
        const c = api.client();
        await c.start();
        await play(api, c, 2);
        const again = await c.start();
        expect(again.status).toBe(200);
        expect(again.body.created).toBe(false);
        expect(again.body.run.current.round).toBe(3);
      });

      it("cannot restart after exploding", async () => {
        const c = api.client();
        await c.start();
        await explode(api, c);
        const again = await c.start();
        expect(again.body.run.status).toBe("exploded");
        expect(again.body.run.current).toBeNull();
      });

      it("ignores a forged or malformed cookie", async () => {
        const c = api.client();
        c.cookie = "__Host-hp_pid=not-a-uuid";
        expect((await c.get("/api/run/state")).body.run).toBeNull();
        const res = await c.start();
        expect(res.status).toBe(201);
        expect(c.cookie).toMatch(/^__Host-hp_pid=[0-9a-f-]{36}$/);
      });

      it("answers 503 when there is no ladder for today", async () => {
        api.time = Date.parse("2030-01-01T12:00:00Z");
        const res = await api.client().start();
        expect(res.status).toBe(503);
        expect(res.body.error).toBe("no_ladder");
      });
    });

    describe("playing", () => {
      it("scores by server time and returns the next category", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, 2500);
        const res = await c.answer(1, "zorble berry");
        expect(res.body).toMatchObject({ outcome: "correct", points: roundPoints(SCORING_V1, 1, 2500) });
        expect(res.body.run.current).toMatchObject({ round: 2, title: ladder.categories[1]!.title });
        expect(res.body.run.score).toBe(roundPoints(SCORING_V1, 1, 2500));
      });

      it("rejects wrong answers without revealing anything", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, 1000);
        const res = await c.answer(1, "banana");
        expect(res.body.outcome).toBe("wrong");
        expect(res.body.run.current.round).toBe(1);
        expect(res.body.run.attemptsLeft).toBe(24);
        expect(JSON.stringify(res.body)).not.toMatch(/Zorbleberry|Plimmet/);
      });

      it("handles a near miss and its confirmation", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, 1000);
        const near = await c.answer(1, "plimet");
        expect(near.body).toMatchObject({ outcome: "near_miss", suggestion: "Plimmet" });
        expect(near.body.run.pending).toEqual({ suggestion: "Plimmet" });
        await api.at(c, 2000);
        const ok = await c.confirm(1, true);
        expect(ok.body).toMatchObject({ outcome: "correct", points: roundPoints(SCORING_V1, 1, 2000) });
      });

      it("treats a listed wrong guess as wrong, not as a near miss, after a store round trip", async () => {
        const withReject = structuredClone(rawLadder);
        withReject.categories[0]!.rejects = ["Plimmed"];
        await store.putLadder(withReject, "approved");
        expect((await store.getLadder(DATE))!.categories[0]!.rejects).toEqual(["Plimmed"]);
        expect((await store.getLadder(DATE))!.categories[1]!.rejects).toEqual([]);
        api = new Api(store);
        const c = api.client();
        await c.start();
        await api.at(c, 1000);
        const wrong = await c.answer(1, "Plimmed");
        expect(wrong.body.outcome).toBe("wrong");
        expect(JSON.stringify(wrong.body)).not.toMatch(/Plimmet/);
        const near = await c.answer(1, "plimet");
        expect(near.body).toMatchObject({ outcome: "near_miss", suggestion: "Plimmet" });
      });

      it("refuses answers before the fuse lights", async () => {
        const c = api.client();
        await c.start();
        const res = await c.answer(1, "Zorbleberry");
        expect(res.status).toBe(409);
        expect(res.body.error).toBe("not_started");
      });

      it("explodes a late answer, and the run is over", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, FUSE_MS + NETWORK_GRACE_MS + 1);
        const res = await c.answer(1, "Zorbleberry");
        expect(res.body.outcome).toBe("too_late");
        expect(res.body.run.status).toBe("exploded");
        expect(res.body.run.result.reachedRound).toBe(1);
      });

      it("accepts a timeout report only when the fuse is out", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, 3000);
        const early = await c.post("/api/run/timeout", { round: 1 });
        expect(early.body.run.status).toBe("active");
        await api.at(c, FUSE_MS);
        const res = await c.post("/api/run/timeout", { round: 1 });
        expect(res.body.outcome).toBe("too_late");
        expect(res.body.run.status).toBe("exploded");
      });

      it("replays the stored response for a repeated request id", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, 1000);
        const body = { round: 1, text: "Zorbleberry", requestId: crypto.randomUUID() };
        const first = await c.post("/api/run/answer", body);
        const second = await c.post("/api/run/answer", body);
        expect(second.body).toEqual(first.body);
        expect(second.body.run.score).toBe(roundPoints(SCORING_V1, 1, 1000));
        const state = await c.get("/api/run/state");
        expect(state.body.run.rounds).toHaveLength(1);
      });

      it("keeps only the outcome of the last request, not the whole response", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, 1000);
        const requestId = crypto.randomUUID();
        await c.post("/api/run/answer", { round: 1, text: "Zorbleberry", requestId });
        const id = c.cookie!.split("=")[1]!;
        const { run } = await store.getPlayerAndRun(id, DATE);
        expect(run!.lastRequest).toEqual({ id: requestId, outcome: { outcome: "correct", points: roundPoints(SCORING_V1, 1, 1000) } });
      });

      it("still replays a whole response stored by the previous version", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, 1000);
        const id = c.cookie!.split("=")[1]!;
        const { run } = await store.getPlayerAndRun(id, DATE);
        const requestId = crypto.randomUUID();
        run!.lastRequest = { id: requestId, response: JSON.stringify({ outcome: "wrong", run: { score: 7 } }) };
        expect(await store.saveRun(run!)).toBe(true);
        const res = await c.post("/api/run/answer", { round: 1, text: "Zorbleberry", requestId });
        expect(res.body).toEqual({ outcome: "wrong", run: { score: 7 } });
      });

      it("does not write to the database when a request changes nothing", async () => {
        const c = api.client();
        await c.start();
        const id = c.cookie!.split("=")[1]!;
        const before = (await store.getPlayerAndRun(id, DATE)).run!.version;
        const res = await c.post("/api/run/timeout", { round: 1 });
        expect(res.body.outcome).toBe("not_active");
        expect((await store.getPlayerAndRun(id, DATE)).run!.version).toBe(before);
      });

      it("loads the ladder once when several requests arrive on a cold instance", async () => {
        const players = [api.client("203.0.113.1"), api.client("203.0.113.2"), api.client("203.0.113.3")];
        const load = vi.spyOn(store, "getLadder");
        const results = await Promise.all(players.map((p) => p.start()));
        expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
        expect(load).toHaveBeenCalledTimes(1);
        load.mockRestore();
      });

      it("resumes mid-run after a reload", async () => {
        const c = api.client();
        await c.start();
        await play(api, c, 3);
        const state = await c.get("/api/run/state");
        expect(state.body.run.current.round).toBe(4);
        expect(state.body.run.rounds).toHaveLength(3);
      });

      it("finishes a perfect day with the bonus, reveal and rank", async () => {
        const c = api.client();
        await c.start();
        await play(api, c, 10, 3000);
        const state = await c.get("/api/run/state");
        const run = state.body.run;
        expect(run.status).toBe("perfect");
        const expected =
          Array.from({ length: 10 }, (_, i) => roundPoints(SCORING_V1, i + 1, 3000)).reduce((a, b) => a + b) + SCORING_V1.perfectBonus;
        expect(run.score).toBe(expected);
        expect(run.result).toMatchObject({ reachedRound: 10, perfect: true, rank: { rank: 1, total: 1, percentile: 100 } });
        expect(run.result.reveal).toHaveLength(10);
        expect(run.result.streak).toEqual({ current: 1, best: 1, perfectDays: 1 });
        expect(run.result.shareCode).toMatch(/^[a-z0-9]{10}$/);
      });

      it("ranks players and computes percentiles", async () => {
        const a = api.client("198.51.100.1");
        const b = api.client("198.51.100.2");
        await a.start();
        await play(api, a, 3);
        await explode(api, a);
        await b.start();
        await play(api, b, 1);
        const res = await explode(api, b);
        expect(res.body.run.result.rank).toEqual({ rank: 2, total: 2, percentile: 0 });
        const resA = await a.get("/api/run/state");
        expect(resA.body.run.result.rank).toEqual({ rank: 1, total: 2, percentile: 100 });
      });
    });

    describe("practice after a lost run", () => {
      type Practice = { token: string; current: { round: number; startsAt: number; deadline: number } | null };
      const startPractice = async (c: Client, token?: string) => c.post("/api/practice/start", token ? { token } : {});
      const lose = async (c: Client, cleared: number) => {
        await c.start();
        await play(api, c, cleared);
        await explode(api, c);
      };

      it("plays to the end without changing the score, the streak, the boards, the stats or anything stored", async () => {
        const c = api.client();
        await lose(c, 5);
        const snapshot = async () => ({
          run: { ...(await c.get("/api/run/state")).body.run, serverNow: 0 },
          me: (await c.get("/api/me")).body.data,
          board: (await c.get("/api/leaderboard")).body,
          stats: (await c.get("/api/stats/today")).body,
          challenge: (await c.get(`/api/challenge/${(await c.get("/api/run/state")).body.run.result.shareCode}`)).body,
        });
        const before = await snapshot();
        const save = vi.spyOn(store, "saveRun");
        const start = vi.spyOn(store, "startRun");

        const started = await startPractice(c);
        expect(started.status).toBe(200);
        expect(started.headers.get("cache-control")).toBe("no-store");
        let practice: Practice = started.body;
        expect(practice.current!.round).toBe(7);

        // Round 7: a wrong guess, a near miss that is confirmed.
        api.time = practice.current!.startsAt + 1000;
        const send = async (action: string, body: Record<string, unknown>) => {
          const res = await c.post(`/api/practice/${action}`, { ...body, token: practice.token });
          expect(res.status).toBe(200);
          practice = res.body.practice;
          return res.body;
        };
        expect((await send("answer", { round: 7, text: "banana" })).outcome).toBe("wrong");
        expect(await send("answer", { round: 7, text: "Plod" })).toMatchObject({ outcome: "near_miss", suggestion: "Plodd" });
        const right = await send("confirm", { round: 7, accept: true });
        expect(right.outcome).toBe("correct");
        expect(right).not.toHaveProperty("points");

        // Round 8 is missed, and practice goes on.
        api.time = practice.current!.deadline;
        expect((await send("timeout", { round: 8 })).outcome).toBe("too_late");
        expect(practice.current!.round).toBe(9);
        for (const round of [9, 10]) {
          api.time = practice.current!.startsAt + 1000;
          expect((await send("answer", { round, text: ANSWERS[round - 1]! })).outcome).toBe("correct");
        }
        expect(practice).toMatchObject({ current: null, rounds: [{ answer: "Plodd" }, { answer: null }, { answer: ANSWERS[8] }, { answer: ANSWERS[9] }] });
        expect((practice as unknown as { reveal: { round: number }[] }).reveal.map((r) => r.round)).toEqual([7, 8, 9, 10]);

        expect(save).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        save.mockRestore();
        start.mockRestore();
        expect(await snapshot()).toEqual(before);

        // A reload after the last round brings the same list back.
        const again = await startPractice(c, practice.token);
        expect(again.body).toMatchObject({ current: null, rounds: (practice as unknown as { rounds: unknown }).rounds });
        expect(again.body.reveal).toHaveLength(4);
      });

      it("shows one question at a time, and no answers until the end", async () => {
        const c = api.client();
        await lose(c, 2);
        const res = await startPractice(c);
        const text = JSON.stringify(res.body);
        expect(text).toContain(ladder.categories[3]!.title);
        for (const cat of ladder.categories.slice(4)) expect(text).not.toContain(cat.title);
        for (const cat of ladder.categories) expect(text).not.toContain(cat.rule);
        for (const cat of ladder.categories) for (const a of cat.answers) expect(text).not.toContain(a.canonical);
        // Asking about a later round gets nothing.
        api.time = res.body.current.startsAt + 1000;
        const ahead = await c.post("/api/practice/answer", { round: 9, text: ANSWERS[8]!, token: res.body.token });
        expect(ahead.body.outcome).toBe("not_active");
        expect(JSON.stringify(ahead.body)).not.toContain(ladder.categories[8]!.title);
        expect((await c.post("/api/practice/timeout", { round: 4, token: res.body.token })).body.outcome).toBe("not_active");
      });

      it("is closed before a run, during one, after round 10 and after a perfect day", async () => {
        const c = api.client("198.51.100.1");
        expect((await startPractice(c)).status).toBe(409);
        await c.start();
        const during = await startPractice(c);
        expect(during.status).toBe(409);
        expect(during.body.error).toBe("no_practice");
        await play(api, c, 9);
        await explode(api, c);
        expect((await startPractice(c)).status).toBe(409);
        const d = api.client("198.51.100.2");
        await d.start();
        await play(api, d, 10);
        expect((await startPractice(d)).status).toBe(409);
      });

      it("refuses a token that was edited, or that belongs to someone else", async () => {
        const a = api.client("198.51.100.1");
        const b = api.client("198.51.100.2");
        await lose(a, 1);
        const { token, current } = (await startPractice(a)).body;
        api.time = current.startsAt + 1000;
        const body = { round: 3, text: ANSWERS[2]!, token };
        await b.start();
        expect((await b.post("/api/practice/answer", body)).status).toBe(409);
        expect((await api.client().post("/api/practice/answer", body)).status).toBe(409);
        // b is still in a real run, so a's token opens nothing there either.
        expect((await startPractice(b, token)).status).toBe(409);
        const [payload, signature] = token.split(".");
        const state = JSON.parse(Buffer.from(payload, "base64url").toString());
        const forged = `${Buffer.from(JSON.stringify({ ...state, first: 10 })).toString("base64url")}.${signature}`;
        expect((await a.post("/api/practice/answer", { ...body, round: 10, token: forged })).status).toBe(409);
        // Starting with a bad token just starts practice from the beginning.
        expect((await startPractice(a, forged)).body.current.round).toBe(3);
        expect((await a.post("/api/practice/answer", body)).body.outcome).toBe("correct");
      });

      it("may be finished after midnight, but not a day later or into the next day's puzzle", async () => {
        const c = api.client();
        await lose(c, 8);
        const { token } = (await startPractice(c)).body;
        await store.putLadder({ ...rawLadder, date: "2026-12-22" }, "approved");
        api.time = Date.parse("2026-12-22T00:00:01Z");
        expect((await c.post("/api/practice/timeout", { round: 10, token })).body).toMatchObject({ outcome: "too_late", practice: { date: DATE, current: null } });
        expect((await startPractice(c, token)).status).toBe(409);
        api.time = Date.parse("2026-12-23T00:00:01Z");
        expect((await c.post("/api/practice/timeout", { round: 10, token })).status).toBe(409);
      });

      it("shares the real run's limit on guesses, and blocks other sites", async () => {
        const c = api.client();
        await lose(c, 0);
        const { token, current } = (await startPractice(c)).body;
        api.time = current.startsAt + 100;
        let last = 200;
        for (let i = 0; i < 61; i++) last = (await c.post("/api/practice/answer", { round: 2, text: `wrong ${i}`, token })).status;
        expect(last).toBe(429);
        for (const action of ["start", "answer", "confirm", "timeout"]) {
          expect((await c.call("POST", `/api/practice/${action}`, {}, { origin: "https://evil.example" })).status, action).toBe(403);
        }
        expect((await c.post("/api/practice/answer", { round: 2, text: "x", token: "x".repeat(1001) })).status).toBe(400);
      });
    });

    describe("daily stats and leaderboards", () => {
      it("reports the killer round, cacheable", async () => {
        const a = api.client("198.51.100.1");
        const b = api.client("198.51.100.2");
        const c = api.client("198.51.100.3");
        await a.start();
        await play(api, a, 2);
        await explode(api, a);
        await b.start();
        await play(api, b, 2);
        await explode(api, b);
        await c.start();
        await explode(api, c);
        const res = await a.get("/api/stats/today");
        expect(res.headers.get("cache-control")).toMatch(/s-maxage=60/);
        expect(res.headers.get("set-cookie")).toBeNull();
        expect(res.body).toMatchObject({
          players: 3,
          finished: 3,
          perfect: 0,
          killer: { round: 3, percent: 67 },
        });
        expect(res.body.reached.slice(0, 4)).toEqual([3, 2, 2, 0]);
        expect(res.body.exploded.slice(0, 4)).toEqual([1, 0, 2, 0]);
      });

      it("lists the global top scores without player ids", async () => {
        const a = api.client("198.51.100.1");
        api.deps.playerName = () => "Lucky Spud 4242";
        await a.start();
        await play(api, a, 2);
        await explode(api, a);
        const res = await a.get("/api/leaderboard");
        expect(res.headers.get("cache-control")).toMatch(/s-maxage=30/);
        expect(res.body.entries).toEqual([
          { rank: 1, name: "Lucky Spud 4242", score: roundPoints(SCORING_V1, 1, 2000) + roundPoints(SCORING_V1, 2, 2000), round: 3, perfect: false },
        ]);
        expect(JSON.stringify(res.body)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
      });

      it("hides a stored name that the current filter refuses", async () => {
        const a = api.client("198.51.100.1");
        // Stands in for a name stored before a word was added to the filter.
        api.deps.playerName = () => "Fuuuck";
        await a.start();
        await play(api, a, 1);
        await explode(api, a);
        expect((await a.get("/api/leaderboard")).body.entries[0].name).toBe("Anonymous potato");
        expect((await a.get("/api/run/state")).body.displayName).toBeNull();
        const code = (await a.get("/api/run/state")).body.run.result.shareCode;
        expect((await a.get(`/api/challenge/${code}`)).body.name).toBe("A friend");
      });

      it("keeps flagged runs off the leaderboard", async () => {
        const a = api.client();
        await a.start();
        await play(api, a, 10, 50);
        const res = await a.get("/api/leaderboard");
        expect(res.body.entries).toEqual([]);
        const state = await a.get("/api/run/state");
        expect(state.body.run.result.rank).toBeNull();
      });
    });

    describe("challenges", () => {
      it("resolves a finished run's share code to name and score only", async () => {
        const a = api.client();
        api.deps.playerName = () => "Brave Tater 1234";
        await a.start();
        await play(api, a, 4);
        const done = await explode(api, a);
        const code = done.body.run.result.shareCode;
        const res = await api.client().get(`/api/challenge/${code}`);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ date: DATE, puzzle: 1, name: "Brave Tater 1234", score: done.body.run.score, round: 5, perfect: false });
      });

      it("hides unfinished runs and unknown codes", async () => {
        const a = api.client();
        const started = await a.start();
        const state = await a.get("/api/run/state");
        expect(state.body.run.result).toBeNull();
        expect(started.body.run.result).toBeNull();
        expect((await a.get("/api/challenge/zzzzzzzzzz")).status).toBe(404);
        expect((await a.get("/api/challenge/BAD")).status).toBe(404);
      });
    });

    describe("friend leagues (removed for now)", () => {
      it("has no league routes", async () => {
        const a = api.client();
        await a.start();
        expect((await a.post("/api/league", { name: "Office Spuds" })).status).toBe(404);
        expect((await a.post("/api/league/join", { code: "abcdefgh" })).status).toBe(404);
        expect((await a.get("/api/leagues")).status).toBe(404);
        expect((await a.get("/api/league/abcdefgh")).status).toBe(404);
      });
    });

    describe("your data (GDPR)", () => {
      it("exports everything stored about the player", async () => {
        const a = api.client();
        api.deps.playerName = () => "Witty Wedge 5150";
        await a.start();
        await play(api, a, 1);
        const res = await a.get("/api/me");
        expect(res.headers.get("content-disposition")).toMatch(/attachment/);
        expect(res.body.about).toMatch(/Questions: privacy@hotpotato\.test/);
        expect(res.body.data.player).toMatchObject({ displayName: "Witty Wedge 5150", streak: 1 });
        expect(res.body.data.runs).toHaveLength(1);
        expect(res.body.data.runs[0].rounds[0].answer).toBe("Zorbleberry");
        expect(res.body.data.runs[0]).toMatchObject({ attemptsThisRound: 0, pendingSuggestion: null });
        expect(res.body.data.runs[0].lastReply.outcome.outcome).toBe("correct");
        expect(Object.keys(res.body.data).sort()).toEqual(["player", "runs"]);
      });

      it("returns no data for a visitor with no cookie", async () => {
        const res = await api.client().get("/api/me");
        expect(res.body.data).toBeNull();
      });

      it("deletes the player and their runs, and clears the cookie", async () => {
        const a = api.client("198.51.100.1");
        const b = api.client("198.51.100.2");
        await a.start();
        const bName = (await b.start()).body.displayName;
        await play(api, a, 1);
        await explode(api, a);
        const del = await a.call("DELETE", "/api/me");
        expect(del.body.deleted).toBe(true);
        expect(del.headers.get("set-cookie")).toMatch(/Max-Age=0/);
        expect(a.cookie).toBeNull();
        // Only b's run (which exploded on round 1) is left anywhere.
        expect((await b.get("/api/leaderboard")).body.entries).toEqual([
          { rank: 1, name: bName, score: 0, round: 1, perfect: false },
        ]);
        expect((await b.get("/api/stats/today")).body.players).toBe(1);
      });

      it("gives every new player a random name, and players cannot choose one", async () => {
        const a = api.client("198.51.100.1");
        const started = await a.start();
        expect(started.body.displayName).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d{3}$/);
        expect((await a.get("/api/run/state")).body.displayName).toBe(started.body.displayName);
        // Starting again keeps the same name.
        expect((await a.start()).body.displayName).toBe(started.body.displayName);
        // There is no route to set a name any more.
        expect((await a.post("/api/me/name", { name: "Custom" })).status).toBe(404);
        expect((await a.post("/api/me/name", { name: null })).status).toBe(404);
      });

      it("never gives two players the same name", async () => {
        const names = ["Jolly Spud 1111", "Jolly Spud 1111", "Jolly Spud 1111", "Sunny Leek 2222"];
        api.deps.playerName = () => names.shift()!;
        const a = api.client("198.51.100.1");
        const b = api.client("198.51.100.2");
        expect((await a.start()).body.displayName).toBe("Jolly Spud 1111");
        // b's first two draws clash with a's name, so the server draws again.
        const second = await b.start();
        expect(second.status).toBe(201);
        expect(second.body.displayName).toBe("Sunny Leek 2222");
      });

      it("gives up after five clashing draws instead of looping", async () => {
        api.deps.playerName = () => "Jolly Spud 1111";
        await api.client("198.51.100.1").start();
        const res = await api.client("198.51.100.2").start();
        expect(res.status).toBe(500);
        expect(JSON.stringify(res.body)).not.toMatch(/Jolly|constraint|duplicate/i);
      });
    });

    describe("security", () => {
      it("blocks cross-site and origin-less state changes", async () => {
        const c = api.client();
        expect((await c.call("POST", "/api/run/start", {}, { origin: "https://evil.example" })).status).toBe(403);
        expect((await c.call("POST", "/api/run/start", {}, { "sec-fetch-site": "cross-site" })).status).toBe(403);
        const noOrigin = await handle(
          new Request(`${ORIGIN}/api/run/start`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
        );
        expect(noOrigin.status).toBe(403);
      });

      it("rejects wrong content types, bad JSON, extra fields and oversized bodies", async () => {
        const c = api.client();
        expect((await c.call("POST", "/api/run/start", {}, { "content-type": "text/plain" })).status).toBe(415);
        const bad = await handle(
          new Request(`${ORIGIN}/api/run/start`, {
            method: "POST",
            headers: { origin: ORIGIN, host: "hotpotato.test", "content-type": "application/json" },
            body: "{nope",
          }),
        );
        expect(bad.status).toBe(400);
        expect((await c.post("/api/run/start", { sneaky: 1 })).status).toBe(400);
        await c.start();
        expect((await c.post("/api/run/answer", { round: 1, text: "x".repeat(3000), requestId: crypto.randomUUID() })).status).toBe(413);
        expect((await c.post("/api/run/answer", { round: 11, text: "x", requestId: crypto.randomUUID() })).status).toBe(400);
        expect((await c.post("/api/run/answer", { round: 1, text: "x", requestId: "no" })).status).toBe(400);
      });

      it("rate limits answers per player", async () => {
        const c = api.client();
        await c.start();
        await api.at(c, 100);
        let last = 200;
        for (let i = 0; i < 61; i++) last = (await c.answer(1, `wrong ${i}`)).status;
        expect(last).toBe(429);
      });

      it("rate limits new players per address, without storing the address", async () => {
        let status = 0;
        for (let i = 0; i < 21; i++) status = (await api.client("192.0.2.55").start()).status;
        expect(status).toBe(429);
        expect((await api.client("192.0.2.56").start()).status).toBe(201);
      });

      it("returns 404 and 405 without details", async () => {
        const c = api.client();
        expect((await c.get("/api/nope")).status).toBe(404);
        const r = await c.call("PUT", "/api/run/start", {});
        expect(r.status).toBe(405);
        expect(r.headers.get("allow")).toBe("POST");
      });

      it("protects the maintenance job with a secret", async () => {
        const c = api.client();
        expect((await c.get("/api/cron/daily")).status).toBe(401);
        const ok = await c.call("GET", "/api/cron/daily", undefined, { authorization: "Bearer cron-test-secret" });
        expect(ok.status).toBe(200);
        expect(ok.body).toMatchObject({ published: 1, purged: 0 });
      });
    });

    describe("full health check", () => {
      const addDay = (n: number) => new Date(Date.parse(`${DATE}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
      const checks = async () => (await api.client().get("/api/health/full")).body.checks;

      it("knows whether the daily job ran and how many ladders are left", async () => {
        api.time = Date.parse(`${DATE}T01:30:00Z`);
        expect(await checks()).toMatchObject({ database: "ok", ladder: "ok", dailyJob: "ok", ladderStock: "low" });
        api.time = Date.parse(`${DATE}T02:30:00Z`);
        expect((await checks()).dailyJob).toBe("late");
        await store.publishLadders(DATE);
        // Day 4 does not count: day 3 is missing, so play would stop there.
        for (const n of [1, 2, 4]) await store.putLadder({ ...rawLadder, date: addDay(n) }, "approved");
        api.time += 60_000;
        expect(await checks()).toMatchObject({ dailyJob: "ok", ladderStock: "low" });
        await store.putLadder({ ...rawLadder, date: addDay(3) }, "approved");
        api.time += 60_000;
        expect(await checks()).toMatchObject({ ladder: "ok", ladderStock: "ok" });
      });

      it("fails on a day without a playable ladder", async () => {
        await store.putLadder(rawLadder, "draft");
        expect((await checks()).ladder).toBe("missing");
      });
    });

    describe("retention", () => {
      it("purges players inactive for 13 months", async () => {
        const a = api.client();
        await a.start();
        api.time = Date.parse("2028-01-22T00:10:00Z");
        const res = await a.call("GET", "/api/cron/daily", undefined, { authorization: "Bearer cron-test-secret" });
        expect(res.body.purged).toBe(1);
        expect((await a.get("/api/me")).body.data).toBeNull();
      });

      it("deletes the old runs of someone who still plays, and keeps the player and newer runs", async () => {
        const a = api.client();
        const cron = () => a.call("GET", "/api/cron/daily", undefined, { authorization: "Bearer cron-test-secret" });
        await a.start();
        const later = "2027-08-01";
        await store.putLadder({ ...rawLadder, date: later }, "approved");
        api.time = Date.parse(`${later}T12:00:00Z`);
        expect((await a.start()).status).toBe(201);

        // Thirteen months after the first run, to the day, it may stay. A day later it goes.
        api.time = Date.parse("2028-01-21T00:10:00Z");
        expect((await cron()).body).toMatchObject({ purged: 0, purgedRuns: 0 });
        api.time = Date.parse("2028-01-22T00:10:00Z");
        expect((await cron()).body).toMatchObject({ purged: 0, purgedRuns: 1 });
        const { player, runs } = (await a.get("/api/me")).body.data;
        expect(runs.map((r: { date: string }) => r.date)).toEqual([later]);
        expect(player.lastPlayedDate).toBe(later);
      });
    });
  });
}

// `handle` is used directly in a few security tests.
import { handle as rawHandle } from "../../src/server/http.ts";
import { MemoryErrorCounter } from "../../src/server/monitor.ts";
function handle(req: Request) {
  return rawHandle(req, {
    store: undefined as unknown as Store,
    limiter: { hit: async () => true },
    errors: new MemoryErrorCounter(),
    now: () => T0,
    ipSalt: "s",
    cronSecret: null,
    secureCookies: true,
  });
}
