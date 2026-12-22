import { useEffect, useRef, useState } from "preact/hooks";
import type { ChallengeResponse, LeaderboardEntry, LeaderboardResponse, PracticeView, RunView, StatsResponse } from "../../shared/api-types.ts";
import { msUntilNextDay } from "../../shared/dates.ts";
import { formatPoints, shareText } from "../../shared/share.ts";
import { ROUNDS, scoreParts, scoringFor } from "../../shared/rules.ts";
import { api, serverNow } from "../api.ts";
import explosion from "../art/explosion.webp";
import { boardRows } from "../board.ts";
import { canPractise } from "../practice.ts";
import { t } from "../strings.ts";
import { Potato } from "./Potato.tsx";
import { ScoreCounter } from "./ScoreCounter.tsx";

function Countdown() {
  const [left, setLeft] = useState(msUntilNextDay(serverNow()));
  useEffect(() => {
    const id = setInterval(() => setLeft(msUntilNextDay(serverNow())), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.floor(left / 1000);
  const hh = String(Math.floor(s / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return (
    <p class="countdown">
      {t.nextPotato} <time>{`${hh}:${mm}:${ss}`}</time>
    </p>
  );
}

function ShareBox(props: { run: RunView }) {
  const text = shareText(props.run, location.origin);
  const [status, setStatus] = useState<string | null>(null);
  async function share() {
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setStatus(t.copied);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setStatus(t.shareFailed);
    }
  }
  return (
    <section class="card share">
      <pre class="share-preview" aria-label="Share text">
        {text}
      </pre>
      <button class="btn big" onClick={() => void share()}>
        {t.share}
      </button>
      {status && (
        <p class="share-status" role="status">
          {status}
        </p>
      )}
    </section>
  );
}

/** Fewer finished runs than this say nothing about the day, so the chart stays hidden. */
const MIN_RUNS_FOR_CHART = 5;

/** Share of finished runs that ended on each round, with the player's own column marked. */
function WhereChart(props: { stats: StatsResponse; mine: number }) {
  const { stats, mine } = props;
  const counts = [...stats.exploded, stats.perfect];
  let finished = stats.finished;
  // The stats are cached for a minute, so they may not include this run yet. An empty
  // column under "You" would look wrong, so count the player in.
  if (counts[mine - 1] === 0) {
    counts[mine - 1] = 1;
    finished += 1;
  }
  const pctOf = (n: number) => Math.round((n / finished) * 100);
  // Worked out from the same counts as the columns, so the sentence and the chart agree.
  const killer = stats.killer && (
    <p class="where-killer">{t.killer(stats.killer.round, pctOf(counts[stats.killer.round - 1]!))}</p>
  );
  if (finished < MIN_RUNS_FOR_CHART) return killer;
  const top = Math.max(1, ...counts);
  return (
    <section class="card where">
      <h2>{t.whereTitle}</h2>
      {killer}
      <ol class="where-bars">
        {counts.map((n, i) => {
          const pct = pctOf(n);
          const you = i + 1 === mine;
          return (
            <li key={i} class={you ? "you" : undefined}>
              <span class="sr-only">
                {i < ROUNDS ? t.whereRound(i + 1, pct) : t.wherePerfect(pct)}
                {you && ` (${t.whereYou})`}
              </span>
              <span class="where-plot" aria-hidden="true">
                {n > 0 && <span class={`where-pct ${you || n === top ? "key" : ""}`}>{pct}%</span>}
                <span class="where-bar" style={{ height: `${(n / top) * 100}%` }} />
              </span>
              <span class="where-label" aria-hidden="true">
                {i < ROUNDS ? i + 1 : "🧊"}
              </span>
              <span class="where-you" aria-hidden="true">
                {you && t.whereYou}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const BOARD_SHORT = 10;

function Board(props: { title: string; entries: LeaderboardEntry[]; me: LeaderboardEntry | null }) {
  const [all, setAll] = useState(false);
  const { rows, below } = boardRows(props.entries, props.me, all ? props.entries.length : BOARD_SHORT);
  const row = (e: LeaderboardEntry, key: string | number) => {
    const mine = props.me !== null && e.name === props.me.name;
    return (
      <li key={key} class={mine ? "me" : undefined}>
        <span class="rank">{formatPoints(e.rank)}</span>
        <span class="name">
          {e.name}
          {mine && <span class="sr-only"> ({t.thatsYou})</span>}
        </span>
        <span class="reached">{e.perfect ? "🧊" : `R${e.round}`}</span>
        <span class="pts">{formatPoints(e.score)}</span>
      </li>
    );
  };
  return (
    <section class="card board">
      <h2>{props.title}</h2>
      {rows.length === 0 ? (
        <p class="muted">{t.noScores}</p>
      ) : (
        <ol class="board-list">
          {rows.map((e) => row(e, e.name))}
          {below && row(below, "me")}
        </ol>
      )}
      {!all && props.entries.length > BOARD_SHORT && (
        <button class="btn small ghost" onClick={() => setAll(true)}>
          {t.showMore}
        </button>
      )}
    </section>
  );
}

export function Result(props: {
  run: RunView;
  stats: StatsResponse | null;
  challenge: ChallengeResponse | null;
  displayName: string | null;
  practice: PracticeView | null;
  /** Practice ended a moment ago: open at the practice card instead of the top. */
  practiceEnded: boolean;
  busy: boolean;
  error: string | null;
  onPractise: () => void;
}) {
  const { run, practice } = props;
  const result = run.result!;
  // Once practice is over, its rounds complete the list of the day's questions.
  const practised = practice?.reveal ? practice : null;
  const reveal = [...result.reveal, ...(practised?.reveal ?? [])];
  const practiceCard = useRef<HTMLElement>(null);
  useEffect(() => {
    if (props.practiceEnded) practiceCard.current?.scrollIntoView({ block: "center" });
  }, []);
  const questions = useRef<HTMLHeadingElement>(null);
  const showQuestions = () => {
    questions.current?.scrollIntoView();
    questions.current?.focus({ preventScroll: true });
  };
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const parts = scoreParts(scoringFor(run.date), run.rounds, result.perfect);
  // Only today's challenge can be compared, and opening your own link is not a challenge.
  const rival = props.challenge && props.challenge.date === run.date && props.challenge.name !== props.displayName ? props.challenge : null;
  useEffect(() => {
    api<LeaderboardResponse>("GET", "/api/leaderboard").then(setBoard, () => {});
  }, []);

  const me: LeaderboardEntry | null =
    props.displayName && result.rank
      ? { rank: result.rank.rank, name: props.displayName, score: result.score, round: result.reachedRound, perfect: result.perfect }
      : null;

  return (
    <main class={`result ${result.perfect ? "is-perfect" : "is-exploded"}`}>
      <section class="result-hero">
        {result.perfect ? (
          <Potato mood="cooled" className="bob" size={240} />
        ) : (
          <img class="result-boom" src={explosion} alt="" width={220} height={220} />
        )}
        {result.perfect ? (
          <h1 class="result-title">{t.perfect}</h1>
        ) : (
          <>
            <p class="result-kicker">{t.explodedKicker}</p>
            <h1 class="result-title">{t.roundLabel(result.reachedRound)}</h1>
          </>
        )}
        {result.perfect && <p class="muted">{t.perfectSub}</p>}
        <p class="final-score">
          <ScoreCounter value={result.score} durationMs={1400} /> <span>{t.points}</span>
        </p>
        {result.score > 0 && (
          <ul class="score-parts">
            <li>
              <strong>{formatPoints(parts.rounds)}</strong> {t.fromRounds}
            </li>
            <li>
              <strong>{formatPoints(parts.speed)}</strong> {t.fromSpeed}
            </li>
            {parts.perfect > 0 && (
              <li>
                <strong>{formatPoints(parts.perfect)}</strong> {t.fromPerfect}
              </li>
            )}
          </ul>
        )}
        <ol class="ladder big" aria-hidden="true">
          {Array.from({ length: ROUNDS }, (_, i) => {
            const cleared = run.rounds.find((x) => x.round === i + 1);
            const cls = cleared ? `done band-${cleared.band}` : i + 1 === result.reachedRound && !result.perfect ? "boom" : "";
            return <li key={i} class={cls} />;
          })}
        </ol>
      </section>

      {rival && (
        <p class="banner challenge-banner" role="note">
          {result.score > rival.score
            ? t.challengeWon(rival.name, formatPoints(result.score - rival.score))
            : result.score < rival.score
              ? t.challengeLost(rival.name, formatPoints(rival.score - result.score))
              : t.challengeTied(rival.name)}
        </p>
      )}

      {canPractise(run) && (
        <section class="card practice" ref={practiceCard}>
          {practised ? (
            <>
              <p role="status">{t.practiceDone(practised.rounds.filter((r) => r.answer !== null).length, practised.rounds.length)}</p>
              <button class="btn small" onClick={showQuestions}>
                {t.practiceAnswers}
              </button>
            </>
          ) : (
            <>
              <h2>{t.practiceTitle}</h2>
              <p>{t.practiceIntro(result.reachedRound + 1 + (practice?.rounds.length ?? 0), ROUNDS)}</p>
              <button class="btn" disabled={props.busy} onClick={props.onPractise}>
                {t.practiceStart}
              </button>
              {props.error && (
                <p class="form-msg" role="alert">
                  {props.error}
                </p>
              )}
            </>
          )}
        </section>
      )}

      <section class="card stats-row">
        <div>
          <strong>{result.rank ? t.rank(result.rank.rank, result.rank.total) : "–"}</strong>
          <span>{result.rank ? t.percentile(result.rank.percentile, result.rank.total) : t.flagged}</span>
        </div>
        <div>
          <strong>{result.streak.current}</strong>
          <span>{t.streak}</span>
        </div>
        <div>
          <strong>{result.streak.best}</strong>
          <span>{t.best}</span>
        </div>
        <div>
          <strong>{result.streak.perfectDays}</strong>
          <span>{t.perfectDays}</span>
        </div>
      </section>

      <ShareBox run={run} />
      <Countdown />

      {props.stats && <WhereChart stats={props.stats} mine={result.perfect ? ROUNDS + 1 : result.reachedRound} />}

      {props.displayName && (
        <p class="player-name">
          {t.playingAs} <strong>{props.displayName}</strong>
        </p>
      )}
      {board && <Board title={t.leaderboard} entries={board.entries} me={me} />}

      <section class="card reveal">
        <h2 ref={questions} tabIndex={-1}>
          {t.yourAnswers}
        </h2>
        <ol class="reveal-list">
          {reveal.map((r) => {
            const cleared = run.rounds.find((x) => x.round === r.round);
            return (
              <li key={r.round} class={r.yourAnswer !== null ? "ok" : "missed"}>
                <p class="reveal-round">
                  {t.roundLabel(r.round)}
                  {r.round > result.reachedRound && ` · ${t.practiceTag}`}
                </p>
                <p class="reveal-title">{r.title}</p>
                {cleared ? (
                  <p>
                    {t.youSaid}: <strong>{r.yourAnswer}</strong>{" "}
                    <span class="muted">
                      ({(cleared.elapsedMs / 1000).toFixed(1)} s, +{formatPoints(cleared.points)})
                    </span>
                  </p>
                ) : r.yourAnswer !== null ? (
                  <p>
                    {t.youSaid}: <strong>{r.yourAnswer}</strong>
                  </p>
                ) : (
                  <p class="muted">{t.noAnswer}</p>
                )}
                {r.samples.length > 0 && (
                  <p class="could">
                    {t.couldHave}: {r.samples.join(", ")}
                    {r.totalAnswers - r.samples.length - (r.yourAnswer ? 1 : 0) > 0 &&
                      `, ${t.more(r.totalAnswers - r.samples.length - (r.yourAnswer ? 1 : 0))}`}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </main>
  );
}
