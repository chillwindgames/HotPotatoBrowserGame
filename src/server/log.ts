/**
 * Server logs: one JSON object per line, for errors and the daily job only.
 * Ordinary requests are not logged by the game (README section 13.3), and no
 * line may carry anything that identifies a player.
 */
export type LogLevel = "info" | "error";
export type LogFields = Record<string, string | number | boolean | null>;

/** Strips anything that could identify a player (ids, addresses) or give access (tokens, URLs with credentials). */
export function redact(s: string): string {
  return s
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, "<url>")
    .replace(/\bbearer\s+[^\s"',]+/gi, "<token>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "<ip>")
    .replace(/\b[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\b/gi, "<ip>")
    .replace(/[^\s@]+@[^\s@]+/g, "<email>")
    .slice(0, 300);
}

/** Every string is redacted here, so a caller cannot forget to. */
export function log(level: LogLevel, event: string, fields: LogFields = {}): void {
  const line: LogFields = { level, event };
  for (const [k, v] of Object.entries(fields)) line[k] = typeof v === "string" ? redact(v) : v;
  (level === "error" ? console.error : console.log)(JSON.stringify(line));
}

export function describeError(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : "unknown";
}
