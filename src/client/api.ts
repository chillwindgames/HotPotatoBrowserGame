/** Small fetch wrapper: JSON in and out, retries with backoff for network blips. */
import type { ApiError } from "../shared/api-types.ts";

export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Server time minus local time, refreshed from every response that carries serverNow. */
let clockOffset = 0;
export function serverNow(): number {
  return Date.now() + clockOffset;
}
export function syncClock(serverTime: number, sentAt: number, receivedAt: number): void {
  // Assume the server stamped the response halfway through the round trip.
  clockOffset = serverTime - (sentAt + receivedAt) / 2;
}

export async function api<T>(method: string, path: string, body?: unknown, retries = 3): Promise<T> {
  let attempt = 0;
  for (;;) {
    const sentAt = Date.now();
    let res: Response;
    try {
      res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      // Network error: retry with the same body (and so the same request id).
      if (attempt++ >= retries) throw new ApiFailure(0, "offline", "offline");
      await sleep(250 * 2 ** attempt);
      continue;
    }
    const receivedAt = Date.now();
    const data = (await res.json().catch(() => null)) as (T & { serverNow?: number; run?: { serverNow?: number } }) | ApiError | null;
    if (res.ok) {
      const d = data as { serverNow?: number; run?: { serverNow?: number } } | null;
      const st = d?.serverNow ?? d?.run?.serverNow;
      if (typeof st === "number") syncClock(st, sentAt, receivedAt);
      return data as T;
    }
    if ((res.status >= 500 || res.status === 429) && attempt++ < retries) {
      await sleep(400 * 2 ** attempt);
      continue;
    }
    const err = data as ApiError | null;
    throw new ApiFailure(res.status, err?.error ?? "error", err?.message ?? "Request failed");
  }
}
