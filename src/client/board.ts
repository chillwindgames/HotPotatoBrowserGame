import type { LeaderboardEntry } from "../shared/api-types.ts";

/**
 * The leaderboard rows to show: the best `limit`, plus the player's own row.
 *
 * The board is cached for 30 seconds, so right after a run it may not have the player
 * yet. If their score belongs in the visible rows it is slotted in; otherwise their row
 * comes back separately as `below`, to show under the list with their real rank.
 */
export function boardRows(
  entries: readonly LeaderboardEntry[],
  me: LeaderboardEntry | null,
  limit: number,
): { rows: LeaderboardEntry[]; below: LeaderboardEntry | null } {
  if (!me) return { rows: entries.slice(0, limit), below: null };
  const listed = entries.find((e) => e.name === me.name);
  let all = [...entries];
  if (!listed) {
    // Behind equal scores: whoever finished first is listed first.
    const at = all.findIndex((e) => e.score < me.score);
    if (at >= 0) all.splice(at, 0, me);
    else if (me.rank <= all.length + 1) all.push(me);
    all = all.map((e) => ({ ...e, rank: 1 + all.filter((x) => x.score > e.score).length }));
  }
  const rows = all.slice(0, limit);
  return { rows, below: rows.some((e) => e.name === me.name) ? null : (listed ?? me) };
}
