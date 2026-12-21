import { EPOCH_DATE } from "./rules.ts";

const DAY_MS = 86_400_000;

/** The game day (UTC) for a moment in time, as YYYY-MM-DD. */
export function gameDate(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  return gameDate(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS);
}

/** Puzzle number shown on the share card: #1 on EPOCH_DATE. */
export function puzzleNumber(date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${EPOCH_DATE}T00:00:00Z`)) / DAY_MS) + 1;
}

/** Milliseconds until the next game day starts (midnight UTC). */
export function msUntilNextDay(nowMs: number): number {
  const next = Date.parse(`${addDays(gameDate(nowMs), 1)}T00:00:00Z`);
  return next - nowMs;
}
