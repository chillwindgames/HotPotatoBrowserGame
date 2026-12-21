/**
 * Checks a deployed site from the outside, the way a visitor would see it.
 * The Monitor workflow runs it on a schedule; it also works by hand:
 *   npm run check:site -- https://example.com [--full]
 *
 * It only sends GET requests, never starts a run, and prints no response
 * bodies. --full also reads the database through /api/health/full.
 */
import { pathToFileURL } from "node:url";

const SECURITY_TXT_MIN_DAYS = 30;
const REQUIRED_HEADERS = ["content-security-policy", "strict-transport-security", "x-content-type-options"];

/** What a failed health check means, for whoever reads the alert. */
const HINTS: Record<string, string> = {
  "redis: down": "rate limits run on their weaker in-memory fallback",
  "errors: high": "players are getting server errors; see the Vercel logs within a day",
  "database: down": "nobody can play",
  "ladder: missing": "today has no ladder, so nobody can play",
  "dailyJob: late": "the daily job has not run, so data retention is not enforced either",
  "ladderStock: low": "fewer than 3 days of ladders are left",
};

type Health = { ok?: unknown; checks?: Record<string, unknown> } | null;

/** Null when the answer is not JSON, which is reported by its status or missing `ok`. */
function parseHealth(text: string): Health {
  try {
    return JSON.parse(text) as Health;
  } catch {
    return null;
  }
}

export async function checkSite(base: string, full: boolean, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<string[]> {
  const problems: string[] = [];

  async function get(path: string): Promise<{ res: Response; text: string } | null> {
    try {
      const res = await fetchImpl(new URL(path, base), { redirect: "error", signal: AbortSignal.timeout(15_000) });
      return { res, text: await res.text() };
    } catch {
      problems.push(`${path} could not be reached`);
      return null;
    }
  }

  async function page(path: string): Promise<string | null> {
    const got = await get(path);
    if (!got) return null;
    if (got.res.status !== 200) problems.push(`${path} answered ${got.res.status}`);
    for (const h of REQUIRED_HEADERS) if (!got.res.headers.get(h)) problems.push(`${path} is missing the ${h} header`);
    // The one cookie is set only when a run starts (README section 10).
    if (got.res.headers.get("set-cookie")) problems.push(`${path} sets a cookie before the player has started a run`);
    return got.res.status === 200 ? got.text : null;
  }

  const home = await page("/");
  // The app's mount point, not the game's name, so a rename raises no false alarm.
  if (home !== null && !home.includes('id="app"')) problems.push("/ does not look like the game");

  const healthPath = full ? "/api/health/full" : "/api/health";
  const health = await get(healthPath);
  if (health) {
    const body = parseHealth(health.text);
    const failed = Object.entries(body?.checks ?? {}).filter(([, v]) => v !== "ok");
    for (const [name, value] of failed) {
      const problem = `${name}: ${String(value)}`;
      problems.push(HINTS[problem] ? `${problem} (${HINTS[problem]})` : problem);
    }
    if (failed.length === 0 && (health.res.status !== 200 || body?.ok !== true)) {
      problems.push(`${healthPath} answered ${health.res.status}`);
    }
  }

  if (full) {
    await page("/privacy");
    const securityTxt = await page("/.well-known/security.txt");
    if (securityTxt !== null) {
      const expires = Date.parse(/^Expires: (.+)$/m.exec(securityTxt)?.[1] ?? "");
      if (!(expires > now + SECURITY_TXT_MIN_DAYS * 86_400_000)) {
        problems.push("security.txt expires within 30 days; any new production deployment renews it");
      }
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const base = args.find((a) => !a.startsWith("--"));
  if (!base) {
    console.error("Usage: npm run check:site -- https://example.com [--full]");
    process.exit(2);
  }
  const problems = await checkSite(base, args.includes("--full"));
  for (const p of problems) console.log(`- ${p}`);
  if (problems.length === 0) console.log("All checks passed.");
  process.exitCode = problems.length ? 1 : 0;
}
