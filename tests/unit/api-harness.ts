import { clearLadderCache, handle, type Deps } from "../../src/server/http.ts";
import { MemoryErrorCounter } from "../../src/server/monitor.ts";
import { MemoryRateLimiter } from "../../src/server/ratelimit.ts";
import type { Store } from "../../src/server/store.ts";
import { T0 } from "./helpers.ts";

export const ORIGIN = "https://hotpotato.test";

/** Drives the API like a browser: keeps the cookie, sends Origin, controls the clock. */
export class Client {
  cookie: string | null = null;
  readonly api: Api;
  readonly ip: string;
  constructor(api: Api, ip = "203.0.113.7") {
    this.api = api;
    this.ip = ip;
  }

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { "x-forwarded-for": this.ip, host: "hotpotato.test", ...headers };
    const bodyless = method === "GET" || method === "HEAD";
    if (!bodyless) {
      h.origin ??= ORIGIN;
      h["content-type"] ??= "application/json";
    }
    if (this.cookie) h.cookie = this.cookie;
    const res = await handle(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers: h,
        body: body === undefined ? (bodyless ? undefined : "{}") : JSON.stringify(body),
      }),
      this.api.deps,
    );
    const set = res.headers.get("set-cookie");
    if (set) {
      const [pair] = set.split(";");
      this.cookie = pair!.endsWith("=") ? null : pair!;
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  }

  get = (path: string) => this.call("GET", path);
  post = (path: string, body?: unknown) => this.call("POST", path, body);
  start = () => this.post("/api/run/start", {});
  answer = (round: number, text: string) =>
    this.post("/api/run/answer", { round, text, requestId: crypto.randomUUID() });
  confirm = (round: number, accept: boolean) =>
    this.post("/api/run/confirm", { round, accept, requestId: crypto.randomUUID() });
}

export class Api {
  time = T0;
  deps: Deps;
  readonly store: Store;
  constructor(store: Store, overrides: Partial<Deps> = {}) {
    this.store = store;
    clearLadderCache();
    this.deps = {
      store,
      limiter: new MemoryRateLimiter(() => this.time),
      errors: new MemoryErrorCounter(() => this.time),
      now: () => this.time,
      ipSalt: "test-salt",
      cronSecret: "cron-test-secret",
      secureCookies: true,
      contactEmail: "privacy@hotpotato.test",
      ...overrides,
    };
  }
  client(ip?: string) {
    return new Client(this, ip);
  }
  /** Moves the clock to the current round's start + ms. */
  async at(client: Client, ms: number) {
    const state = await client.get("/api/run/state");
    this.time = state.body.run.current.startsAt + ms;
  }
}
