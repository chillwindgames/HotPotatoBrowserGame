import { useEffect, useState } from "preact/hooks";
import type { LeaderboardResponse, RunView, StatsResponse } from "../../shared/api-types.ts";
import { msUntilNextDay } from "../../shared/dates.ts";
import { formatPoints, shareText } from "../../shared/share.ts";
import { ROUNDS } from "../../shared/rules.ts";
import { api, ApiFailure, serverNow } from "../api.ts";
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

function Board(props: { title: string; entries: LeaderboardResponse["entries"] }) {
  return (
    <section class="card board">
      <h2>{props.title}</h2>
      {props.entries.length === 0 ? (
        <p class="muted">{t.noScores}</p>
      ) : (
        <ol class="board-list">
          {props.entries.map((e, i) => (
            <li key={i}>
              <span class="rank">{e.rank}</span>
              <span class="name">{e.name}</span>
              <span class="reached">{e.perfect ? "🧊" : `R${e.round}`}</span>
              <span class="pts">{formatPoints(e.score)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function NameForm(props: { name: string | null; onSaved: (n: string | null) => void }) {
  const [value, setValue] = useState(props.name ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  async function save(e: Event) {
    e.preventDefault();
    try {
      const res = await api<{ displayName: string | null }>("POST", "/api/me/name", { name: value.trim() || null });
      props.onSaved(res.displayName);
      setMsg(t.saved);
    } catch (err) {
      setMsg(err instanceof ApiFailure ? err.message : t.error);
    }
  }
  return (
    <form class="inline-form" onSubmit={save}>
      <label for="display-name">{t.yourName}</label>
      <div class="row">
        <input
          id="display-name"
          value={value}
          maxLength={20}
          placeholder={t.namePlaceholder}
          autocomplete="nickname"
          onInput={(e) => setValue((e.target as HTMLInputElement).value)}
        />
        <button class="btn small" type="submit">
          {t.save}
        </button>
      </div>
      {msg && (
        <p class="form-msg" role="status">
          {msg}
        </p>
      )}
    </form>
  );
}

export function Result(props: {
  run: RunView;
  stats: StatsResponse | null;
  displayName: string | null;
  onName: (n: string | null) => void;
}) {
  const { run } = props;
  const result = run.result!;
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  // The board is CDN-cached for 30 s. After a name change, skip the cache once so the player sees it.
  const loadBoard = (fresh = false) => {
    api<LeaderboardResponse>("GET", fresh ? `/api/leaderboard?fresh=${Date.now()}` : "/api/leaderboard").then(setBoard, () => {});
  };
  useEffect(() => loadBoard(), []);

  return (
    <main class={`result ${result.perfect ? "is-perfect" : "is-exploded"}`}>
      <section class="result-hero">
        {result.perfect ? (
          <Potato mood="cooled" className="bob" size={240} />
        ) : (
          <img class="result-boom" src="/art/explosion.webp" alt="" width={220} height={220} />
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
        <ol class="ladder big" aria-hidden="true">
          {Array.from({ length: ROUNDS }, (_, i) => {
            const cleared = run.rounds.find((x) => x.round === i + 1);
            const cls = cleared ? `done band-${cleared.band}` : i + 1 === result.reachedRound && !result.perfect ? "boom" : "";
            return <li key={i} class={cls} />;
          })}
        </ol>
      </section>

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
      {props.stats?.killer && <p class="today-stats">{t.killer(props.stats.killer.round, props.stats.killer.percent)}</p>}

      <ShareBox run={run} />
      <Countdown />

      <section class="card reveal">
        <h2>{t.yourAnswers}</h2>
        <ol class="reveal-list">
          {result.reveal.map((r) => {
            const cleared = run.rounds.find((x) => x.round === r.round);
            return (
              <li key={r.round} class={cleared ? "ok" : "missed"}>
                <p class="reveal-round">{t.roundLabel(r.round)}</p>
                <p class="reveal-title">{r.title}</p>
                {cleared ? (
                  <p>
                    {t.youSaid}: <strong>{r.yourAnswer}</strong>{" "}
                    <span class="muted">
                      ({(cleared.elapsedMs / 1000).toFixed(1)} s, +{formatPoints(cleared.points)})
                    </span>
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

      <section class="card">
        <NameForm
          name={props.displayName}
          onSaved={(n) => {
            props.onName(n);
            loadBoard(true);
          }}
        />
      </section>
      {board && <Board title={t.leaderboard} entries={board.entries.slice(0, 20)} />}
    </main>
  );
}
