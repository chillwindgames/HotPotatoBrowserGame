import type { ChallengeResponse, StatsResponse } from "../../shared/api-types.ts";
import { formatPoints } from "../../shared/share.ts";
import { t } from "../strings.ts";
import { Potato } from "./Potato.tsx";

export function Home(props: {
  puzzle: number;
  date: string;
  stats: StatsResponse | null;
  challenge: ChallengeResponse | null;
  leagueInvite: string | null;
  busy: boolean;
  error: string | null;
  hasActiveRun: boolean;
  onPlay: () => void;
}) {
  const { stats, challenge } = props;
  return (
    <main class="home">
      <div class="hero">
        <p class="puzzle-no">{t.puzzle(props.puzzle)}</p>
        <h1 class="logo">
          <span class="logo-hot">Hot</span> <span class="logo-potato">Potato</span>
        </h1>
        <p class="tagline">{t.tagline}</p>
        <Potato mood="calm" className="bob" size={260} />
      </div>

      {challenge && (
        <p class="banner challenge-banner" role="note">
          {challenge.date === props.date
            ? t.challenge(challenge.name, challenge.round, formatPoints(challenge.score), challenge.perfect)
            : t.challengeOld}
        </p>
      )}
      {props.leagueInvite && !challenge && (
        <p class="banner" role="note">
          {t.joinPrompt(props.leagueInvite)} {t.joinAfterPlaying}
        </p>
      )}

      <button class="btn big play" onClick={props.onPlay} disabled={props.busy}>
        {props.hasActiveRun ? t.resume : t.play}
      </button>
      {props.error && (
        <p class="banner error" role="alert">
          {props.error}
        </p>
      )}

      <section class="card how-to" aria-labelledby="how-to-title">
        <h2 id="how-to-title">{t.howToTitle}</h2>
        <ol>
          {t.howTo.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </section>

      {stats && stats.players > 0 && (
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
