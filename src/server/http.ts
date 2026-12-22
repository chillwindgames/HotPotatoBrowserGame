/**
 * The whole API as one Web-standard handler: Request in, Response out.
 * Vercel runs it as a single function (api/[...path].ts); the local dev
 * server and the tests call it directly.
 */
import { z } from "zod";
import type {
  AnswerResponse,
  ChallengeResponse,
  LeaderboardResponse,
  PracticeResponse,
  PracticeView,
  RunView,
  StartResponse,
  StateResponse,
  StatsResponse,
} from "../shared/api-types.ts";
import { addDays, gameDate, puzzleNumber } from "../shared/dates.ts";
import { MAX_ANSWER_LENGTH, ROUNDS } from "../shared/rules.ts";
import { compileLadder, type CompiledLadder } from "./content.ts";
import {
  confirmSuggestion,
  currentStreak,
  newRun,
  reportTimeout,
  RoundNotStartedError,
  settle,
  submitAnswer,
  toRunView,
  type Outcome,
  type PlayerRecord,
  type RunRecord,
} from "./game.ts";
import { describeError, log } from "./log.ts";
import type { ErrorCounter } from "./monitor.ts";
import { displayableName } from "./names.ts";
import { randomPlayerName } from "./player-names.ts";
import {
  canPractise,
  newPractice,
  openPractice,
  practiceAnswer,
  practiceConfirm,
  practiceTimeout,
  resumePractice,
  sealPractice,
  toPracticeView,
  type PracticeOutcome,
  type PracticeState,
} from "./practice.ts";
import type { RateLimiter } from "./ratelimit.ts";
import { ANONYMOUS_NAME, isFinished, NameTakenError, type Store } from "./store.ts";

export interface Deps {
  store: Store;
  limiter: RateLimiter;
  /** Counts server errors for the health check. */
  errors: ErrorCounter;
  now: () => number;
  /** Secret used to pseudonymise IP addresses in rate-limit keys, and to sign practice tokens. */
  ipSalt: string;
  /** Secret for the daily maintenance job (Vercel Cron sends it as a bearer token). */
  cronSecret: string | null;
  /** Cookies get the Secure attribute and __Host- prefix unless false (plain-http local dev only). */
  secureCookies: boolean;
  /** Where players send data requests (CONTACT_EMAIL), shown in the data export. */
  contactEmail?: string | null;
  /** Makes a new player's random name. Defaults to randomPlayerName; tests pass their own. */
  playerName?: () => string;
}

export const COOKIE = "__Host-hp_pid";
export const DEV_COOKIE = "hp_pid";
const COOKIE_MAX_AGE = 400 * 24 * 3600;
const MAX_BODY_BYTES = 2048;
const LADDER_TTL_MS = 5 * 60_000;
const RETENTION_MONTHS = 13;
/** This many server errors within 10 to 20 minutes fails the health check. */
const ERROR_ALERT_COUNT = 3;
/** Fewer ladders than this after today fails the full health check. */
const MIN_DAYS_AHEAD = 3;
/** The daily job runs between 00:00 and 00:59 UTC; from this hour on it counts as missed. */
const DAILY_JOB_DUE_HOUR = 2;

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const BASE_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...BASE_HEADERS, "Cache-Control": "no-store", ...extra },
  });
}

function errorResponse(e: HttpError): Response {
  const extra: Record<string, string> = e.status === 429 ? { "Retry-After": "30" } : {};
  return json({ error: e.code, message: e.message }, e.status, extra);
}

// ---------- request helpers ----------

function parseCookies(header: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    out.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return out;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function cookieName(deps: Deps): string {
  return deps.secureCookies ? COOKIE : DEV_COOKIE;
}

function readPlayerId(req: Request, deps: Deps): string | null {
  const v = parseCookies(req.headers.get("cookie")).get(cookieName(deps));
  return v && UUID_RE.test(v) ? v : null;
}

function setCookieHeader(deps: Deps, id: string): string {
  const secure = deps.secureCookies ? "; Secure" : "";
  return `${cookieName(deps)}=${id}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`;
}

function clearCookieHeader(deps: Deps): string {
  const secure = deps.secureCookies ? "; Secure" : "";
  return `${cookieName(deps)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
}

/** Blocks cross-site requests to state-changing routes (README section 12.1). */
function checkOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new HttpError(403, "forbidden", "Cross-site request blocked.");
  }
  if (!origin) throw new HttpError(403, "forbidden", "Missing Origin header.");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, "forbidden", "Bad Origin header.");
  }
  if (originHost !== host) throw new HttpError(403, "forbidden", "Cross-origin request blocked.");
}

async function readJson<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "Send JSON.");
  }
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new HttpError(413, "too_large", "Request too large.");
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    throw new HttpError(413, "too_large", "Request too large.");
  }
  let data: unknown;
  try {
    data = text === "" ? {} : JSON.parse(text);
  } catch {
    throw new HttpError(400, "bad_json", "Malformed JSON.");
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new HttpError(400, "invalid", "Invalid request.");
  return parsed.data;
}

/** The client's address. Vercel sets these headers itself and drops any the client sends. */
function clientIp(req: Request): string {
  const fwd = req.headers.get("x-vercel-forwarded-for") ?? req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares secrets in constant time (by comparing their hashes), so timing reveals nothing. */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i]! ^ v[i]!;
  return diff === 0;
}

/** IP addresses are never stored: rate-limit keys use a keyed hash that changes every day. */
async function ipKey(req: Request, deps: Deps): Promise<string> {
  return hmacHex(deps.ipSalt, `${gameDate(deps.now())}|${clientIp(req)}`);
}

async function limit(deps: Deps, key: string, max: number, windowSec: number): Promise<void> {
  if (!(await deps.limiter.hit(key, max, windowSec))) {
    throw new HttpError(429, "rate_limited", "Slow down a little and try again.");
  }
}

const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
// Bytes at or above this limit are discarded, so every character is equally likely (no modulo bias).
const UNBIASED_LIMIT = 256 - (256 % CODE_ALPHABET.length);
export function randomCode(length: number): string {
  let out = "";
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < UNBIASED_LIMIT && out.length < length) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
    }
  }
  return out;
}
const CODE_RE = /^[23456789abcdefghjkmnpqrstuvwxyz]{8,12}$/;

// ---------- ladder cache (README section 7: answer sets live in memory per instance) ----------

const ladderCache = new Map<string, { ladder: CompiledLadder | null; at: number }>();

/** Loads under way, so requests that arrive together on a cold instance share one query. */
const ladderLoads = new Map<string, Promise<CompiledLadder | null>>();

async function loadLadder(deps: Deps, date: string): Promise<CompiledLadder | null> {
  const hit = ladderCache.get(date);
  const now = Date.now();
  if (hit && now - hit.at < LADDER_TTL_MS) return hit.ladder;
  const underway = ladderLoads.get(date);
  if (underway) return underway;
  const load = fetchLadder(deps, date, now).finally(() => {
    if (ladderLoads.get(date) === load) ladderLoads.delete(date);
  });
  ladderLoads.set(date, load);
  return load;
}

async function fetchLadder(deps: Deps, date: string, now: number): Promise<CompiledLadder | null> {
  const raw = await deps.store.getLadder(date);
  const ladder = raw ? compileLadder(raw) : null;
  ladderCache.set(date, { ladder, at: now });
  for (const key of ladderCache.keys()) if (key < addDays(date, -2)) ladderCache.delete(key);
  return ladder;
}

/** For tests: forget cached ladders. */
export function clearLadderCache(): void {
  ladderCache.clear();
  ladderLoads.clear();
}

async function requireLadder(deps: Deps, date: string): Promise<CompiledLadder> {
  const ladder = await loadLadder(deps, date);
  if (!ladder) throw new HttpError(503, "no_ladder", "Today's potato is still in the oven. Try again soon.");
  return ladder;
}

// ---------- run helpers ----------

async function viewFor(deps: Deps, run: RunRecord, player: PlayerRecord | null, ladder: CompiledLadder): Promise<RunView> {
  const now = deps.now();
  const today = run.date;
  let rank: { rank: number; total: number; percentile: number } | null = null;
  if (isFinished(run, now) && !run.flagged) {
    // Rank among everyone else who finished, so it is right before and after this run is saved.
    const others = await deps.store.rank(run.date, run.score, now, run.id);
    const r = { rank: others.rank, total: others.total + 1 };
    // Share of the other finishers this run beat (100 when alone).
    const percentile = r.total > 1 ? Math.round(((r.total - r.rank) / (r.total - 1)) * 100) : 100;
    rank = { ...r, percentile };
  }
  const streak = {
    current: currentStreak(player, today, addDays(today, -1)),
    best: player?.bestStreak ?? 0,
    perfectDays: player?.perfectDays ?? 0,
  };
  return toRunView(run, ladder, now, { rank, streak });
}

/** Loads today's run, applies the fuse, saves if it exploded meanwhile. */
async function loadRun(deps: Deps, playerId: string, date: string) {
  const { player, run } = await deps.store.getPlayerAndRun(playerId, date);
  if (run && settle(run, deps.now())) await deps.store.saveRun(run);
  return { player, run };
}

const answerBody = z.object({
  round: z.number().int().min(1).max(ROUNDS),
  text: z.string().min(1).max(MAX_ANSWER_LENGTH * 4),
  requestId: z.string().uuid(),
});

const confirmBody = z.object({
  round: z.number().int().min(1).max(ROUNDS),
  accept: z.boolean(),
  requestId: z.string().uuid(),
});

const timeoutBody = z.object({ round: z.number().int().min(1).max(ROUNDS) });

/**
 * Shared flow for answer / confirm: load, act, save with optimistic locking,
 * replay a stored response for a repeated request id (README section 13).
 */
async function mutateRun(
  req: Request,
  deps: Deps,
  requestId: string | null,
  act: (run: RunRecord, ladder: CompiledLadder, now: number) => Outcome,
): Promise<Response> {
  const playerId = readPlayerId(req, deps);
  if (!playerId) throw new HttpError(409, "no_run", "Start today's run first.");
  const date = gameDate(deps.now());
  for (let attempt = 0; attempt < 3; attempt++) {
    // Side by side: on a fresh server instance the ladder is not in memory yet.
    const [{ player, run }, ladder] = await Promise.all([
      deps.store.getPlayerAndRun(playerId, date),
      requireLadder(deps, date),
    ]);
    if (!run) throw new HttpError(409, "no_run", "Start today's run first.");
    if (requestId && run.lastRequest?.id === requestId) {
      if ("response" in run.lastRequest) return json(JSON.parse(run.lastRequest.response));
      const replay: AnswerResponse = { ...run.lastRequest.outcome, run: await viewFor(deps, run, player, ladder) };
      return json(replay);
    }
    const now = deps.now();
    let outcome: Outcome;
    try {
      outcome = act(run, ladder, now);
    } catch (e) {
      if (e instanceof RoundNotStartedError) throw new HttpError(409, "not_started", "The fuse is not lit yet.");
      throw e;
    }
    const view = await viewFor(deps, run, player, ladder);
    const body: AnswerResponse = { ...outcome, run: view };
    // Nothing changed (the round or run is already over), so there is nothing to save.
    if (outcome.outcome === "not_active") return json(body);
    if (requestId) run.lastRequest = { id: requestId, outcome };
    if (await deps.store.saveRun(run)) return json(body);
    // Someone else changed the run (a double tap on another request): retry on fresh state.
  }
  throw new HttpError(409, "conflict", "Please try again.");
}

// ---------- routes ----------

type Handler = (req: Request, deps: Deps, params: string[]) => Promise<Response>;

const routes: Array<{ method: string; pattern: RegExp; handler: Handler; mutating?: boolean }> = [];
function route(method: string, pattern: RegExp, handler: Handler, mutating = method !== "GET") {
  routes.push({ method, pattern, handler, mutating });
}

/**
 * Health results are reused per instance for a while, so hammering these public
 * routes costs neither Redis commands nor database time.
 */
const healthCache = new WeakMap<Deps, Map<string, { until: number; checks: Checks }>>();
type Checks = Record<string, "ok" | "down" | "high" | "missing" | "late" | "low">;
const HEALTH_TTL_MS = 30_000;
/** The full check reads the database, so a good result is kept longer. */
const FULL_HEALTH_TTL_MS = 5 * 60_000;

async function health(deps: Deps, name: string, ttlMs: number, run: () => Promise<Checks>): Promise<Response> {
  let cache = healthCache.get(deps);
  if (!cache) healthCache.set(deps, (cache = new Map()));
  const now = deps.now();
  const hit = cache.get(name);
  const checks = hit && now < hit.until ? hit.checks : await run();
  const ok = Object.values(checks).every((c) => c === "ok");
  // A failure is only kept briefly, so recovery shows quickly.
  if (checks !== hit?.checks) cache.set(name, { until: now + (ok ? ttlMs : HEALTH_TTL_MS), checks });
  return json({ ok, checks: checks }, ok ? 200 : 503);
}

async function quickChecks(deps: Deps): Promise<Checks> {
  const errors = await deps.errors.recent();
  if (errors === null) return { redis: "down" };
  return { redis: "ok", errors: errors >= ERROR_ALERT_COUNT ? "high" : "ok" };
}

async function fullChecks(deps: Deps): Promise<Checks> {
  const now = deps.now();
  const today = gameDate(now);
  const quick = await quickChecks(deps);
  let schedule: Awaited<ReturnType<Store["schedule"]>>;
  try {
    schedule = await deps.store.schedule(today);
  } catch (e) {
    log("error", "database_unreachable", { error: describeError(e) });
    return { ...quick, database: "down" };
  }
  const jobDue = new Date(now).getUTCHours() >= DAILY_JOB_DUE_HOUR;
  return {
    ...quick,
    database: "ok",
    ladder: schedule.today === null ? "missing" : "ok",
    dailyJob: jobDue && schedule.today === "approved" ? "late" : "ok",
    ladderStock: schedule.daysAhead < MIN_DAYS_AHEAD ? "low" : "ok",
  };
}

// The quick check never touches the database: calling it every few minutes would keep
// Neon awake around the clock and use up its free compute hours (README section 13.3).
route("GET", /^\/api\/health$/, async (_req, deps) => health(deps, "quick", HEALTH_TTL_MS, () => quickChecks(deps)));
route("GET", /^\/api\/health\/full$/, async (_req, deps) => health(deps, "full", FULL_HEALTH_TTL_MS, () => fullChecks(deps)));

route("GET", /^\/api\/run\/state$/, async (req, deps) => {
  const now = deps.now();
  const date = gameDate(now);
  const playerId = readPlayerId(req, deps);
  const body: StateResponse = { date, puzzle: puzzleNumber(date), serverNow: now, run: null, displayName: null };
  if (playerId) {
    const { player, run } = await loadRun(deps, playerId, date);
    body.displayName = displayableName(player?.displayName ?? null);
    if (run) body.run = await viewFor(deps, run, player, await requireLadder(deps, date));
  }
  return json(body);
});

route("POST", /^\/api\/run\/start$/, async (req, deps) => {
  await readJson(req, z.object({}).strict());
  const now = deps.now();
  const date = gameDate(now);
  const ladder = await requireLadder(deps, date);
  let playerId = readPlayerId(req, deps);
  const headers: Record<string, string> = {};
  if (!playerId) {
    // New players are the cheapest thing to create, so they are limited per IP.
    await limit(deps, `start:${await ipKey(req, deps)}`, 20, 3600);
    playerId = crypto.randomUUID();
  }
  headers["Set-Cookie"] = setCookieHeader(deps, playerId);
  const run = newRun({ id: crypto.randomUUID(), playerId, date, shareCode: randomCode(10), now });
  // New players get a random, unique name (README section 10). A clash is very
  // unlikely (about 13 million names), so a few retries are plenty.
  let started: Awaited<ReturnType<Store["startRun"]>> | null = null;
  for (let attempt = 0; !started; attempt++) {
    try {
      started = await deps.store.startRun(run, (deps.playerName ?? randomPlayerName)());
    } catch (e) {
      if (!(e instanceof NameTakenError) || attempt >= 4) throw e;
    }
  }
  if (!started.created && settle(started.run, now)) await deps.store.saveRun(started.run);
  const view = await viewFor(deps, started.run, started.player, ladder);
  const body: StartResponse = { created: started.created, run: view, displayName: displayableName(started.player.displayName) };
  return json(body, started.created ? 201 : 200, headers);
});

route("POST", /^\/api\/run\/answer$/, async (req, deps) => {
  const body = await readJson(req, answerBody);
  const playerId = readPlayerId(req, deps);
  // One Redis command per answer (README section 13.1).
  if (playerId) await limit(deps, `ans:${playerId}`, 60, 60);
  const text = body.text.slice(0, MAX_ANSWER_LENGTH);
  return mutateRun(req, deps, body.requestId, (run, ladder, now) => submitAnswer(run, ladder, body.round, text, now));
});

route("POST", /^\/api\/run\/confirm$/, async (req, deps) => {
  const body = await readJson(req, confirmBody);
  return mutateRun(req, deps, body.requestId, (run, _ladder, now) => confirmSuggestion(run, body.round, body.accept, now));
});

route("POST", /^\/api\/run\/timeout$/, async (req, deps) => {
  const body = await readJson(req, timeoutBody);
  return mutateRun(req, deps, null, (run, _ladder, now) =>
    reportTimeout(run, body.round, now) ? { outcome: "too_late" } : { outcome: "not_active" },
  );
});

// ---------- practice (practice.ts): reads the run once to start, and never writes to the database ----------

const practiceToken = z.string().min(1).max(1000);

async function practiceView(deps: Deps, playerId: string, state: PracticeState, ladder: CompiledLadder, now: number): Promise<PracticeView> {
  const token = await sealPractice(state, playerId, (text) => hmacHex(deps.ipSalt, text));
  return toPracticeView(state, ladder, token, now);
}

function readPractice(deps: Deps, playerId: string, token: string): Promise<PracticeState | null> {
  return openPractice(token, playerId, (text) => hmacHex(deps.ipSalt, text), safeEqual);
}

/** Starts practice after an exploded run, or picks it up again when the browser still has a token from today. */
route("POST", /^\/api\/practice\/start$/, async (req, deps) => {
  const body = await readJson(req, z.object({ token: practiceToken.optional() }).strict());
  const now = deps.now();
  const date = gameDate(now);
  const playerId = readPlayerId(req, deps);
  if (!playerId) throw new HttpError(409, "no_practice", "Practice opens after today's run.");
  let state = body.token ? await readPractice(deps, playerId, body.token) : null;
  if (state?.date === date) {
    resumePractice(state, now);
  } else {
    const { run } = await loadRun(deps, playerId, date);
    if (!canPractise(run)) throw new HttpError(409, "no_practice", "Practice opens after today's run.");
    state = newPractice(run, now);
  }
  return json(await practiceView(deps, playerId, state, await requireLadder(deps, date), now));
});

async function mutatePractice(
  req: Request,
  deps: Deps,
  token: string,
  act: (state: PracticeState, ladder: CompiledLadder, now: number) => PracticeOutcome,
): Promise<Response> {
  const playerId = readPlayerId(req, deps);
  const state = playerId ? await readPractice(deps, playerId, token) : null;
  const now = deps.now();
  // Practice that is under way at midnight may be finished.
  if (!playerId || !state || state.date < addDays(gameDate(now), -1)) {
    throw new HttpError(409, "no_practice", "Start practice again.");
  }
  const ladder = await requireLadder(deps, state.date);
  let outcome: PracticeOutcome;
  try {
    outcome = act(state, ladder, now);
  } catch (e) {
    if (e instanceof RoundNotStartedError) throw new HttpError(409, "not_started", "The fuse is not lit yet.");
    throw e;
  }
  const body: PracticeResponse = { ...outcome, practice: await practiceView(deps, playerId, state, ladder, now) };
  return json(body);
}

route("POST", /^\/api\/practice\/answer$/, async (req, deps) => {
  const body = await readJson(req, answerBody.omit({ requestId: true }).extend({ token: practiceToken }));
  const playerId = readPlayerId(req, deps);
  // Shares the real run's limit, so practice is no faster way to guess at the answer lists.
  if (playerId) await limit(deps, `ans:${playerId}`, 60, 60);
  const text = body.text.slice(0, MAX_ANSWER_LENGTH);
  return mutatePractice(req, deps, body.token, (state, ladder, now) => practiceAnswer(state, ladder, body.round, text, now));
});

route("POST", /^\/api\/practice\/confirm$/, async (req, deps) => {
  const body = await readJson(req, confirmBody.omit({ requestId: true }).extend({ token: practiceToken }));
  return mutatePractice(req, deps, body.token, (state, _ladder, now) => practiceConfirm(state, body.round, body.accept, now));
});

route("POST", /^\/api\/practice\/timeout$/, async (req, deps) => {
  const body = await readJson(req, timeoutBody.extend({ token: practiceToken }));
  return mutatePractice(req, deps, body.token, (state, _ladder, now) => practiceTimeout(state, body.round, now));
});

route("GET", /^\/api\/stats\/today$/, async (_req, deps) => {
  const now = deps.now();
  const date = gameDate(now);
  const s = await deps.store.stats(date, now);
  let killer: StatsResponse["killer"] = null;
  if (s.finished > 0) {
    let best = -1;
    s.exploded.forEach((n, i) => {
      if (n > 0 && (best < 0 || n > s.exploded[best]!)) best = i;
    });
    if (best >= 0) killer = { round: best + 1, percent: Math.round((s.exploded[best]! / s.finished) * 100) };
  }
  const body: StatsResponse = { ...s, puzzle: puzzleNumber(date), killer };
  return json(body, 200, { "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=60" });
});

route("GET", /^\/api\/leaderboard$/, async (_req, deps) => {
  const now = deps.now();
  const date = gameDate(now);
  // Names are re-checked on the way out, so a newly blocked word also hides older names.
  const entries = (await deps.store.leaderboard(date, 50, now)).map((e) => ({
    ...e,
    name: e.name === ANONYMOUS_NAME ? e.name : (displayableName(e.name) ?? ANONYMOUS_NAME),
  }));
  const body: LeaderboardResponse = { date, entries };
  return json(body, 200, { "Cache-Control": "public, max-age=0, s-maxage=30, stale-while-revalidate=30" });
});

route("GET", /^\/api\/challenge\/([a-z0-9]{1,16})$/, async (_req, deps, [code]) => {
  if (!CODE_RE.test(code!)) throw new HttpError(404, "not_found", "Challenge not found.");
  const found = await deps.store.challenge(code!);
  if (!found || !isFinished(found.run, deps.now())) throw new HttpError(404, "not_found", "Challenge not found.");
  const { run } = found;
  if (run.status === "active") settle(run, deps.now());
  const body: ChallengeResponse = {
    date: run.date,
    puzzle: puzzleNumber(run.date),
    name: displayableName(found.displayName) ?? "A friend",
    score: run.score,
    round: run.currentRound,
    perfect: run.status === "perfect",
  };
  return json(body, 200, { "Cache-Control": "public, max-age=60, s-maxage=300" });
});

route("GET", /^\/api\/me$/, async (req, deps) => {
  const playerId = readPlayerId(req, deps);
  if (playerId) await limit(deps, `export:${playerId}`, 20, 3600);
  const data = playerId ? await deps.store.exportPlayer(playerId) : null;
  const body = {
    exportedAt: new Date(deps.now()).toISOString(),
    about:
      "Everything Spudfuse stores about you. Your player id is a random number kept in a cookie. " +
      (deps.contactEmail ? `Questions: ${deps.contactEmail}` : "Questions: see the contact address on the privacy page."),
    data,
  };
  return json(body, 200, { "Content-Disposition": 'attachment; filename="spudfuse-my-data.json"' });
});

route("DELETE", /^\/api\/me$/, async (req, deps) => {
  const playerId = readPlayerId(req, deps);
  if (playerId) await limit(deps, `delete:${playerId}`, 10, 3600);
  const deleted = playerId ? await deps.store.deletePlayer(playerId) : false;
  return json({ deleted }, 200, { "Set-Cookie": clearCookieHeader(deps) });
});

/** Daily maintenance (Vercel Cron): publish due ladders, enforce data retention. */
route(
  "GET",
  /^\/api\/cron\/daily$/,
  async (req, deps) => {
    if (!deps.cronSecret || !(await safeEqual(req.headers.get("authorization") ?? "", `Bearer ${deps.cronSecret}`))) {
      throw new HttpError(401, "unauthorized", "Unauthorized.");
    }
    const today = gameDate(deps.now());
    const published = await deps.store.publishLadders(today);
    const cutoff = new Date(`${today}T00:00:00Z`);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
    const purged = await deps.store.purgeOld(cutoff.toISOString().slice(0, 10));
    const tomorrow = await deps.store.getLadder(addDays(today, 1));
    const result = { published, purged: purged.players, purgedRuns: purged.runs, tomorrowReady: tomorrow !== null };
    log(result.tomorrowReady ? "info" : "error", "daily_job", result);
    return json(result);
  },
  false,
);

/** The path as it may appear in a log: a challenge code belongs to one player's run. */
function loggablePath(path: string): string {
  return path.replace(/^(\/api\/challenge)\/.*$/, "$1/:code");
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  // HEAD is GET without the body (uptime monitors use it).
  const method = req.method === "HEAD" ? "GET" : req.method;
  const res = await dispatch(req, method, deps);
  return req.method === "HEAD" ? new Response(null, { status: res.status, headers: res.headers }) : res;
}

async function dispatch(req: Request, method: string, deps: Deps): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, "");
  try {
    const matching = routes.filter((r) => r.pattern.test(path));
    if (matching.length === 0) throw new HttpError(404, "not_found", "Not found.");
    const r = matching.find((x) => x.method === method);
    if (!r) {
      return json({ error: "method_not_allowed", message: "Method not allowed." }, 405, {
        Allow: [...new Set(matching.map((x) => x.method))].join(", "),
      });
    }
    if (r.mutating) checkOrigin(req);
    const params = r.pattern.exec(path)!.slice(1);
    return await r.handler(req, deps, params);
  } catch (e) {
    const known = e instanceof HttpError ? e : null;
    if (known && known.status < 500) return errorResponse(known);
    // Never leak details to the client; log without personal data.
    log("error", known ? known.code : "api_error", { method: req.method, path: loggablePath(path), error: describeError(e) });
    await deps.errors.record();
    if (known) return errorResponse(known);
    return json({ error: "server_error", message: "Something went wrong. Please try again." }, 500);
  }
}
