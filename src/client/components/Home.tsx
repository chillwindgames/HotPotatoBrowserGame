import type { ChallengeResponse, StatsResponse } from "../../shared/api-types.ts";
import { scoringFor } from "../../shared/rules.ts";
import { formatPoints } from "../../shared/share.ts";
import { t } from "../strings.ts";
import { Potato } from "./Potato.tsx";

export function Home(props: {
  /** Null until the server has said which potato is today's; only the title shows meanwhile. */
  today: { puzzle: number; date: string } | null;
  stats: StatsResponse | null;
  challenge: ChallengeResponse | null;
  busy: boolean;
  error: string | null;
  hasActiveRun: boolean;
  onPlay: () => void;
}) {
  const { stats, challenge, today } = props;
  return (
    <main class="home" aria-busy={today === null}>
      <div class="hero">
        {today ? (
          <p class="puzzle-no">{t.puzzle(today.puzzle)}</p>
        ) : (
          <p class="puzzle-no pending" aria-hidden="true">
            {t.puzzle(0)}
          </p>
        )}
        <h1 class="logo">
          <span class="logo-hot">Hot</span> <span class="logo-potato">Potato</span>
        </h1>
        <p class="tagline">{t.tagline}</p>
        <Potato mood="calm" className="bob" size={260} />
      </div>

      {today && challenge && (
        <p class="banner challenge-banner" role="note">
          {challenge.date === today.date
            ? t.challenge(challenge.name, challenge.round, formatPoints(challenge.score), challenge.perfect)
            : t.challengeOld}
        </p>
      )}

      {today && (
        <button class="btn big play" onClick={props.onPlay} disabled={props.busy}>
          {props.hasActiveRun ? t.resume : t.play}
        </button>
      )}
      {props.error && (
        <p class="banner error" role="alert">
          {props.error}
        </p>
      )}

      {today && (
        <section class="card how-to" aria-labelledby="how-to-title">
          <h2 id="how-to-title">{t.howToTitle}</h2>
          <ol>
            {t.howTo.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>{t.howToScoring(scoringFor(today.date))}</li>
          </ol>
        </section>
      )}

      {today && stats && stats.players > 0 && (
        <p class="today-stats">
          {t.statsToday(stats.players)}
          {stats.killer && (
            <>
              {" · "}
              {t.killer(stats.killer.round, stats.killer.percent)}
            </>
          )}
        </p>
      )}
    </main>
  );
}
