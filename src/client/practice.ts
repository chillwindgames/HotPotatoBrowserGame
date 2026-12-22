/**
 * Practice mode in the browser. The server keeps nothing about practice: it
 * hands out a signed token, which stays in this tab's session storage so a
 * reload does not lose the player's place, and goes when the tab closes.
 */
import type { AnswerResponse, PracticeResponse, PracticeView, RunView } from "../shared/api-types.ts";
import { ROUNDS } from "../shared/rules.ts";
import { api, ApiFailure } from "./api.ts";

const KEY = "hp_practice";

function savedToken(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function saveToken(token: string): void {
  try {
    sessionStorage.setItem(KEY, token);
  } catch {
    /* practice still works, it just starts over after a reload */
  }
}

export function hasSavedPractice(): boolean {
  return savedToken() !== null;
}

/** Only a run that exploded with rounds left has anything to practise. */
export function canPractise(run: RunView): boolean {
  return run.result !== null && !run.result.perfect && run.result.reachedRound < ROUNDS;
}

/** Starts practice for today's run, or picks it up where this tab left off. */
export async function startPractice(): Promise<PracticeView> {
  const token = savedToken();
  const practice = await api<PracticeView>("POST", "/api/practice/start", token ? { token } : {});
  saveToken(practice.token);
  return practice;
}

export type PracticeRounds = PracticeView["rounds"];

/** What the game screen plays: a run, plus the finished practice rounds when practising. */
export type GameRun = RunView & { practised?: PracticeRounds };

export interface GameReply extends Omit<AnswerResponse, "run"> {
  run: GameRun;
}

/** Sends the game screen's requests: "answer", "confirm" or "timeout". */
export type Send = (action: "answer" | "confirm" | "timeout", body: Record<string, unknown>) => Promise<GameReply>;

/** A real run: every answer counts. The request id lets the server recognise a retry. */
export const sendRun: Send = (action, body) =>
  api<AnswerResponse>("POST", `/api/run/${action}`, action === "timeout" ? body : { ...body, requestId: crypto.randomUUID() });

/** The finished run with the practice round in play laid over it. The score stays the run's own. */
export function practiceRun(run: RunView, practice: PracticeView): GameRun {
  return {
    ...run,
    status: practice.current ? "active" : run.status,
    current: practice.current,
    pending: practice.pending,
    practised: practice.rounds,
  };
}

/**
 * Practice: the same requests, with the latest token in place of a stored run.
 * They go out strictly one at a time: a timeout report that crosses an answer
 * still on its way would otherwise start from the same token and undo it.
 */
export function practiceSender(
  run: RunView,
  first: PracticeView,
  on: { update: (p: PracticeView) => void; gone: () => void },
): Send {
  let token = first.token;
  let last: Promise<unknown> = Promise.resolve();
  return (action, body) => {
    const job = last.then(async () => {
      const { practice, ...outcome } = await api<PracticeResponse>("POST", `/api/practice/${action}`, { ...body, token });
      token = practice.token;
      saveToken(token);
      on.update(practice);
      return { ...outcome, run: practiceRun(run, practice) };
    });
    last = job.catch((e: unknown) => {
      // The player's data was deleted in another tab, or the puzzle is days old: asking again cannot help.
      if (e instanceof ApiFailure && e.code === "no_practice") on.gone();
    });
    return job;
  };
}
