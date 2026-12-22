/** JSON shapes exchanged between the browser and /api. No answer lists appear here before a run ends. */
import type { SpeedBand } from "./rules.ts";

export type RunStatus = "active" | "exploded" | "perfect";

export interface RoundView {
  round: number;
  title: string;
  rule: string;
  /** Server time (epoch ms) when the fuse lights. */
  startsAt: number;
  /** Server time (epoch ms) when the fuse burns out. */
  deadline: number;
}

export interface ClearedRound {
  round: number;
  answer: string;
  elapsedMs: number;
  points: number;
  band: SpeedBand;
}

export interface RevealRound {
  round: number;
  title: string;
  rule: string;
  yourAnswer: string | null;
  /** A sample of other valid answers, never the full list. */
  samples: string[];
  totalAnswers: number;
}

export interface RunResult {
  reachedRound: number;
  perfect: boolean;
  score: number;
  reveal: RevealRound[];
  shareCode: string;
  rank: { rank: number; total: number; percentile: number } | null;
  streak: { current: number; best: number; perfectDays: number };
}

export interface RunView {
  date: string;
  puzzle: number;
  status: RunStatus;
  score: number;
  rounds: ClearedRound[];
  current: RoundView | null;
  /** A near-miss correction waiting for the player to confirm. */
  pending: { suggestion: string } | null;
  attemptsLeft: number;
  serverNow: number;
  result: RunResult | null;
}

export interface StateResponse {
  date: string;
  puzzle: number;
  serverNow: number;
  run: RunView | null;
  /** The player's random leaderboard name, once they have started a run. */
  displayName: string | null;
}

export interface StartResponse {
  created: boolean;
  run: RunView;
  /** The player's random leaderboard name. */
  displayName: string | null;
}

export type AnswerOutcome = "correct" | "wrong" | "near_miss" | "too_late" | "not_active";

export interface AnswerResponse {
  outcome: AnswerOutcome;
  points?: number;
  suggestion?: string;
  run: RunView;
}

/** Practice after an exploded run. It never counts: no points, and nothing is saved on the server. */
export interface PracticeView {
  date: string;
  /** The practice rounds that are over. `answer` is null for a miss. */
  rounds: { round: number; answer: string | null }[];
  /** The round in play, or null once every round is over. */
  current: RoundView | null;
  pending: { suggestion: string } | null;
  /** Sample answers for the practice rounds, only once every round is over. */
  reveal: RevealRound[] | null;
  /** The signed practice state. The browser sends the latest one back with each request. */
  token: string;
  serverNow: number;
}

export interface PracticeResponse {
  outcome: AnswerOutcome;
  suggestion?: string;
  practice: PracticeView;
}

export interface StatsResponse {
  date: string;
  puzzle: number;
  players: number;
  finished: number;
  /** reached[i] = finished runs that reached round i + 1. */
  reached: number[];
  /** exploded[i] = finished runs that exploded on round i + 1. */
  exploded: number[];
  perfect: number;
  killer: { round: number; percent: number } | null;
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  score: number;
  round: number;
  perfect: boolean;
  you?: boolean;
}

export interface LeaderboardResponse {
  date: string;
  entries: LeaderboardEntry[];
}

export interface ChallengeResponse {
  date: string;
  puzzle: number;
  name: string;
  score: number;
  round: number;
  perfect: boolean;
}

export interface ApiError {
  error: string;
  message: string;
}
