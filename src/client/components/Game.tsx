import { useEffect, useRef, useState } from "preact/hooks";
import { basePoints, FUSE_MS, FUSE_TIERS, ROUNDS, scoringFor, speedPoints } from "../../shared/rules.ts";
import { formatPoints } from "../../shared/share.ts";
import { ApiFailure, serverNow } from "../api.ts";
import explosion from "../art/explosion.webp";
import type { GameReply, GameRun, Send } from "../practice.ts";
import { restAudio, sfx, startSizzle, stopSizzle, vibrate } from "../sound.ts";
import { t } from "../strings.ts";
import { Fuse } from "./Fuse.tsx";
import { moodFor, Potato, type Mood } from "./Potato.tsx";
import { ScoreCounter } from "./ScoreCounter.tsx";

type Feedback = { kind: "wrong" | "correct" | "near" | "error" | "missed"; text: string; key: number } | null;

const GAME_MOODS: readonly Mood[] = ["calm", "nervous", "panicked"];
/** The sunglasses drawing is only needed at the very end, so it loads from this round on. */
const COOLED_FROM_ROUND = 8;
const LATE_MOODS: readonly Mood[] = [...GAME_MOODS, "cooled"];

/** How hot the kitchen is: 0 at round 1, 1 at round 10. */
export function heatFor(round: number): number {
  return Math.min(1, Math.max(0, (round - 1) / (ROUNDS - 1)));
}

export function Game(props: {
  run: GameRun;
  send: Send;
  onFinished: (run: GameRun) => void;
  announce: (s: string) => void;
  /** Set in practice mode: leaves practice and goes back to the result. */
  onExit?: () => void;
}) {
  const practice = props.run.practised !== undefined;
  const [run, setRun] = useState(props.run);
  const [text, setText] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [suggestion, setSuggestion] = useState<string | null>(props.run.pending?.suggestion ?? null);
  const [suggestionFor, setSuggestionFor] = useState<string | null>(null);
  const [phase, setPhase] = useState<"intro" | "live" | "toss" | "boom">("intro");
  const [mood, setMood] = useState<Mood>("calm");
  const [lastPoints, setLastPoints] = useState<{ points: number; key: number } | null>(null);
  /** Speed bonus an answer would earn right now, refreshed once a second. */
  const [speedNow, setSpeedNow] = useState(0);
  const scoring = scoringFor(props.run.date);
  const progress = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  // Requests go out one at a time, in order, so a fast follow-up (typing right after
  // pressing "No") waits for the one in flight instead of being dropped.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inFlight = useRef<string | null>(null);
  const timeoutSent = useRef<number | null>(null);
  const lastTick = useRef(-1);
  const litRound = useRef(0);
  const finished = useRef(false);

  const current = run.current;
  // Keep showing the last category while the potato explodes.
  const lastCategory = useRef(current);
  if (current) lastCategory.current = current;
  const category = current ?? lastCategory.current;
  const round = category?.round ?? run.result?.reachedRound ?? 1;

  // Keep the keyboard up: the input keeps focus for the whole run.
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [phase, round]);

  // How much of the current fuse has burned, read by the fuse drawing.
  const runRef = useRef(run);
  runRef.current = run;
  const fuseProgress = () => {
    const c = runRef.current.current;
    if (!c) return progress.current;
    return Math.min(1, Math.max(0, (serverNow() - c.startsAt) / (c.deadline - c.startsAt)));
  };

  // The clock: the potato's mood, the ticking, phase changes and the timeout report.
  // Ten checks a second are plenty for these; the fuse draws itself (see Fuse.tsx).
  useEffect(() => {
    const loop = () => {
      const now = serverNow();
      const c = run.current;
      if (c && !finished.current) {
        if (now < c.startsAt) {
          progress.current = 0;
          setPhase((p) => (p === "toss" || p === "boom" ? p : "intro"));
        } else {
          // The server sets each round's fuse length (it gets shorter in later rounds).
          const fuse = c.deadline - c.startsAt;
          const elapsed = now - c.startsAt;
          const left = Math.max(0, 1 - elapsed / fuse);
          progress.current = 1 - left;
          // Light each round's fuse exactly once. A loop still holding the previous
          // round (before React swaps it out) must not undo the toss animation.
          if (litRound.current !== c.round) {
            litRound.current = c.round;
            setPhase((p) => (p === "boom" ? p : "live"));
            setFeedback((f) => (f?.kind === "correct" || f?.kind === "missed" ? null : f));
            const shorter = FUSE_TIERS.some((tier) => tier.fromRound === c.round && c.round > 1);
            props.announce(t.announceRound(c.round, c.title, shorter ? Math.round(fuse / 1000) : null));
            startSizzle(heatFor(c.round));
          }
          setMood(moodFor(c.round, left));
          const secondsLeft = Math.ceil((fuse - elapsed) / 1000);
          if (secondsLeft !== lastTick.current && secondsLeft > 0) {
            lastTick.current = secondsLeft;
            setSpeedNow(speedPoints(scoring, c.round, elapsed));
            if (secondsLeft <= 3) {
              sfx.tick(true);
              vibrate(30);
            } else if (secondsLeft <= 5) sfx.tick(false);
            if (secondsLeft === 5) props.announce(t.secondsLeft(5));
          }
          // A practice round waits while the player is in another tab or app.
          if (elapsed >= fuse && timeoutSent.current !== c.round && !(practice && document.hidden)) {
            timeoutSent.current = c.round;
            void reportTimeout(c.round);
          }
        }
      }
    };
    loop();
    const id = setInterval(loop, 100);
    return () => clearInterval(id);
  }, [run]);

  useEffect(() => {
    // Fetch the explosion now, so it appears the moment the fuse runs out.
    new Image().src = explosion;
    return () => {
      stopSizzle();
      restAudio();
    };
  }, []);

  function apply(res: GameReply) {
    setRun(res.run);
    if (practice) {
      if (res.outcome === "too_late") missRound();
      if (!res.run.current && !finished.current) {
        finished.current = true;
        stopSizzle();
        setTimeout(() => props.onFinished(res.run), 1600);
      }
      return;
    }
    if (res.run.status !== "active" && !finished.current) {
      finished.current = true;
      stopSizzle();
      if (res.run.status === "perfect") {
        setMood("cooled");
        sfx.perfect();
        setTimeout(() => props.onFinished(res.run), 1600);
      } else {
        setPhase("boom");
        sfx.boom();
        vibrate([80, 40, 200]);
        setTimeout(() => props.onFinished(res.run), 2400);
      }
    }
  }

  /** Practice only: the fuse ran out, so say so and move on. No explosion, nothing is lost. */
  function missRound() {
    sfx.wrong();
    vibrate(60);
    setText("");
    setSuggestion(null);
    setFeedback({ kind: "missed", text: t.practiceMissed, key: Date.now() });
    props.announce(t.practiceMissed);
    setPhase("toss");
    stopSizzle();
    lastTick.current = -1;
  }

  async function reportTimeout(r: number) {
    // Wait a moment so the server's clock agrees the fuse is out.
    await new Promise((res) => setTimeout(res, 300));
    try {
      const res = await props.send("timeout", { round: r });
      if (res.run.status === "active" && res.run.current?.round === r) {
        // Clocks disagree slightly; ask again shortly.
        timeoutSent.current = null;
      }
      apply(res);
    } catch {
      timeoutSent.current = null;
    }
  }

  async function send(kind: "answer" | "confirm", accept = true) {
    const c = run.current;
    if (!c || finished.current) return;
    if (serverNow() < c.startsAt) return;
    const answer = text.trim();
    if (kind === "answer" && answer === "") return;
    // A second Enter on the same request while it is still on its way is ignored.
    const key = `${kind}|${c.round}|${accept}|${answer}`;
    if (inFlight.current === key) return;
    inFlight.current = key;
    const call = () => props.send(kind, kind === "answer" ? { round: c.round, text: answer } : { round: c.round, accept });
    const job = queue.current.then(() => (finished.current ? null : call()));
    queue.current = job.catch(() => undefined);
    try {
      const res = await job;
      if (!res) return;
      if (kind === "confirm" && !accept) {
        // The player said no: nothing to celebrate or scold, just keep the run in step.
        apply(res);
        return;
      }
      switch (res.outcome) {
        case "correct": {
          sfx.correct();
          vibrate(20);
          setText("");
          setSuggestion(null);
          if (!practice) setLastPoints({ points: res.points ?? 0, key: Date.now() });
          setFeedback({ kind: "correct", text: practice ? t.practiceCorrect : t.correctPoints(res.points ?? 0), key: Date.now() });
          props.announce(practice ? t.practiceCorrect : t.announceCorrect(res.points ?? 0));
          setPhase("toss");
          stopSizzle();
          lastTick.current = -1;
          break;
        }
        case "near_miss":
          sfx.nearMiss();
          setSuggestion(res.suggestion ?? null);
          setSuggestionFor(answer);
          setFeedback({ kind: "near", text: t.didYouMean(res.suggestion ?? ""), key: Date.now() });
          props.announce(t.didYouMean(res.suggestion ?? ""));
          break;
        case "wrong":
          sfx.wrong();
          vibrate(60);
          setSuggestion(null);
          setText("");
          setFeedback({ kind: "wrong", text: t.wrong[Math.floor(Math.random() * t.wrong.length)]!, key: Date.now() });
          props.announce(t.announceWrong);
          break;
        default:
          break;
      }
      apply(res);
    } catch (e) {
      const msg = e instanceof ApiFailure && e.code === "offline" ? t.offline : t.error;
      setFeedback({ kind: "error", text: msg, key: Date.now() });
    } finally {
      if (inFlight.current === key) inFlight.current = null;
      input.current?.focus({ preventScroll: true });
    }
  }

  function onSubmit(e: Event) {
    e.preventDefault();
    // A near miss is confirmed by submitting the same text again.
    if (suggestion && text.trim() === suggestionFor) void send("confirm", true);
    else void send("answer");
  }

  function onInput(e: Event) {
    const v = (e.target as HTMLInputElement).value;
    setText(v);
    if (suggestion && v.trim() !== suggestionFor) {
      setSuggestion(null);
      setFeedback(null);
    }
  }

  const showCategory = (phase === "live" || phase === "boom") && category;
  const waiting = (phase === "intro" || phase === "toss") && current;

  return (
    <main class={`game phase-${phase}`}>
      <header class="hud">
        <ol class="ladder" aria-label={t.roundOf(round, ROUNDS)}>
          {Array.from({ length: ROUNDS }, (_, i) => {
            const r = i + 1;
            const cleared = run.rounds.find((x) => x.round === r);
            const practised = run.practised?.find((x) => x.round === r);
            const cls = cleared
              ? `done band-${cleared.band}`
              : practised
                ? practised.answer !== null
                  ? "done"
                  : "boom"
                : practice && r === run.result?.reachedRound
                  ? "boom"
                  : r === round
                    ? "now"
                    : "";
            return <li key={r} class={cls} aria-hidden="true" />;
          })}
        </ol>
        {practice ? (
          <button type="button" class="btn small ghost practice-exit" onClick={props.onExit} aria-label={t.practiceExitLabel}>
            {t.practiceExit}
          </button>
        ) : (
          <div class="score" aria-live="off">
            <ScoreCounter value={run.score} class="score-value" />
            <span class="score-unit">{t.points}</span>
            {lastPoints && (
              <span key={lastPoints.key} class="points-pop">
                {t.correctPoints(lastPoints.points)}
              </span>
            )}
          </div>
        )}
      </header>

      <section class="stage">
        <Fuse progress={fuseProgress} lit={phase === "live"} />
        <div class="category-card" aria-live="off">
          <p class="round-label">
            {practice && <strong class="practice-tag">{t.practiceTag}</strong>}
            {t.roundOf(round, ROUNDS)}
            {current && (
              <span class={current.deadline - current.startsAt < FUSE_MS ? "fuse-length shorter" : "fuse-length"}>
                {" · "}
                {t.fuseSeconds(Math.round((current.deadline - current.startsAt) / 1000))}
              </span>
            )}
          </p>
          {waiting && <h1 class="category intro-text">{t.getReady}</h1>}
          {showCategory && (
            <>
              <h1 class="category">{category.title}</h1>
              <p class="rule">{category.rule}</p>
            </>
          )}
          {phase === "live" && current && !practice && (
            <p class="worth" aria-hidden="true">
              {formatPoints(basePoints(scoring, current.round))} {t.points} <span>{t.speedNow(speedNow)}</span>
            </p>
          )}
        </div>
        <div class="potato-wrap">
          {phase === "boom" ? (
            <img class="explosion" src={explosion} alt="The potato explodes into mashed potato" width={320} height={320} />
          ) : (
            <Potato
              key={phase === "toss" ? `toss-${round}` : `potato-${round}`}
              mood={phase === "toss" ? "calm" : mood}
              moods={round >= COOLED_FROM_ROUND ? LATE_MOODS : GAME_MOODS}
              className={phase === "toss" ? "toss" : "drop-in"}
            />
          )}
        </div>
        {phase === "boom" && <p class="boom-text">{t.boom}</p>}
      </section>

      <form class="answer-bar" onSubmit={onSubmit} autocomplete="off">
        {feedback && (
          <p key={feedback.key} class={`feedback ${feedback.kind}`} role="status">
            {feedback.text}
            {feedback.kind === "near" && <span class="hint"> {t.confirmHint}</span>}
          </p>
        )}
        {suggestion && (
          <div class="near-actions">
            <button type="button" class="btn small yes" onClick={() => void send("confirm", true)}>
              {t.yes}
            </button>
            <button
              type="button"
              class="btn small ghost"
              onClick={() => {
                setSuggestion(null);
                setFeedback(null);
                setText("");
                void send("confirm", false);
              }}
            >
              {t.no}
            </button>
          </div>
        )}
        <div class="answer-row">
          <label class="sr-only" for="answer">
            {t.inputLabel}
          </label>
          <input
            id="answer"
            ref={input}
            value={text}
            onInput={onInput}
            placeholder={t.inputPlaceholder}
            maxLength={60}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            enterkeyhint="send"
            // Turns off iOS autocorrect suggestions.
            {...{ autocorrect: "off" }}
            disabled={phase === "boom"}
            aria-describedby="round-status"
          />
          {/* Never disabled while playing: a disabled submit button would swallow a fast Enter. send() ignores empty input. */}
          <button type="submit" class="btn throw" disabled={phase === "boom"}>
            {t.submit}
          </button>
        </div>
        <p id="round-status" class="sr-only">
          {current ? t.roundOf(current.round, ROUNDS) : ""}
        </p>
      </form>
    </main>
  );
}
