/** The spoiler-free share card text. It never contains categories or answers. */
import type { RunView } from "./api-types.ts";
import type { SpeedBand } from "./rules.ts";
import { ROUNDS } from "./rules.ts";

const BAND_EMOJI: Record<SpeedBand, string> = { fast: "🟢", steady: "🟡", close: "🟠" };

export function formatPoints(n: number): string {
  return n.toLocaleString("en-US");
}

export function shareText(run: RunView, origin: string): string {
  const result = run.result;
  if (!result) throw new Error("run is not finished");
  const potatoes = "🥔".repeat(run.rounds.length);
  const ending = result.perfect ? "🧊" : "💥";
  const headline = result.perfect ? `Perfect day! All ${ROUNDS} rounds` : `Round ${result.reachedRound}`;
  const speed = run.rounds.map((r) => BAND_EMOJI[r.band]).join("");
  const lines = [
    `Hot Potato #${run.puzzle}`,
    `${potatoes}${ending} ${headline}`,
    `${speed}${speed ? " " : ""}${formatPoints(result.score)} pts`,
    `Beat me: ${origin}/?c=${result.shareCode}`,
  ];
  return lines.join("\n");
}
