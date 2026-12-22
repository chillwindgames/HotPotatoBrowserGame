import { useEffect, useRef, useState } from "preact/hooks";
import type { ChallengeResponse, PracticeView, RunView, StartResponse, StateResponse, StatsResponse } from "../shared/api-types.ts";
import { api, ApiFailure } from "./api.ts";
import { Game } from "./components/Game.tsx";
import { Home } from "./components/Home.tsx";
import { GearIcon, SpeakerIcon } from "./components/Icons.tsx";
import { PolicyNote } from "./components/PolicyNote.tsx";
import { Result } from "./components/Result.tsx";
import { loadCalmMotion, MOTION_KEY, Settings } from "./components/Settings.tsx";
import { canPractise, hasSavedPractice, practiceRun, practiceSender, sendRun, startPractice, type Send } from "./practice.ts";
import { isMuted, loadSoundPref, setMuted, sfx, unlockAudio } from "./sound.ts";
import { t } from "./strings.ts";

type Screen = "loading" | "home" | "game" | "practice" | "result";
const CODE_RE = /^[23456789abcdefghjkmnpqrstuvwxyz]{8,12}$/;

function readParam(name: string): string | null {
  const v = new URLSearchParams(location.search).get(name)?.trim().toLowerCase() ?? null;
  return v && CODE_RE.test(v) ? v : null;
}

export function App() {
  const [screen, setScreen] = useState<Screen>("loading");
  const [state, setState] = useState<StateResponse | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [practice, setPractice] = useState<PracticeView | null>(null);
  /** Practice has just ended, so the result opens at the practice card. */
  const [practiceEnded, setPracticeEnded] = useState(false);
  const practiceSend = useRef<Send | null>(null);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [challenge, setChallenge] = useState<ChallengeResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [muted, setMutedState] = useState(loadSoundPref());
  const [calmMotion, setCalmMotion] = useState(loadCalmMotion());

  useEffect(() => {
    document.documentElement.classList.toggle("calm-motion", calmMotion);
  }, [calmMotion]);

  async function load() {
    try {
      const s = await api<StateResponse>("GET", "/api/run/state");
      setState(s);
      setRun(s.run);
      setScreen(s.run?.result ? "result" : "home");
      // Practice finished before a reload: fetch it again, so every question is still listed.
      if (s.run && canPractise(s.run) && hasSavedPractice()) startPractice().then(setPractice, () => {});
    } catch (e) {
      setError(e instanceof ApiFailure && e.code === "no_ladder" ? t.noLadder : t.error);
      setScreen("home");
    }
    api<StatsResponse>("GET", "/api/stats/today").then(setStats, () => {});
    const c = readParam("c");
    if (c) api<ChallengeResponse>("GET", `/api/challenge/${c}`).then(setChallenge, () => {});
  }

  useEffect(() => {
    void load();
  }, []);

  async function play() {
    unlockAudio();
    sfx.click();
    if (run && run.status === "active") {
      setScreen("game");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<StartResponse>("POST", "/api/run/start", {});
      setRun(res.run);
      setState((s) => (s ? { ...s, displayName: res.displayName } : s));
      setScreen(res.run.result ? "result" : "game");
    } catch (e) {
      setError(e instanceof ApiFailure && e.code === "no_ladder" ? t.noLadder : t.error);
    } finally {
      setBusy(false);
    }
  }

  function finished(r: RunView) {
    setRun(r);
    setScreen("result");
    api<StatsResponse>("GET", "/api/stats/today").then(setStats, () => {});
    window.scrollTo(0, 0);
  }

  async function practise() {
    if (!run) return;
    unlockAudio();
    sfx.click();
    setBusy(true);
    setError(null);
    try {
      const p = await startPractice();
      // The day changed while this result was open: its practice is over.
      if (p.date !== run.date) throw new ApiFailure(409, "no_practice", "over");
      setPractice(p);
      practiceSend.current = practiceSender(run, p, {
        update: setPractice,
        gone: () => {
          setError(t.practiceGone);
          setScreen("result");
        },
      });
      if (p.current) {
        setScreen("practice");
        window.scrollTo(0, 0);
      }
    } catch (e) {
      setError(e instanceof ApiFailure && e.code === "no_practice" ? t.practiceGone : t.error);
    } finally {
      setBusy(false);
    }
  }

  function toggleSound() {
    unlockAudio();
    setMuted(!muted);
    setMutedState(!muted);
  }

  return (
    <div class={`app screen-${screen === "practice" ? "game" : screen}`}>
      <nav class="topbar" aria-label="Game controls">
        <button class="icon-btn" onClick={toggleSound} aria-pressed={!muted} aria-label={muted ? t.soundOff : t.soundOn}>
          <SpeakerIcon muted={muted} />
        </button>
        <button class="icon-btn" onClick={() => setSettingsOpen(true)} aria-label={t.settings}>
          <GearIcon />
        </button>
      </nav>

      {(screen === "home" || screen === "result") && state && <PolicyNote today={state.date} />}

      {/* While loading, Home shows the same title and potato as index.html, so nothing flickers. */}
      {(screen === "loading" || (screen === "home" && state)) && (
        <Home
          today={screen === "home" ? state : null}
          stats={stats}
          challenge={challenge}
          busy={busy}
          error={error}
          hasActiveRun={run?.status === "active"}
          onPlay={() => void play()}
        />
      )}
      {screen === "home" && !state && (
        <main class="home">
          <p class="banner error" role="alert">
            {error ?? t.error}
          </p>
          <button class="btn big" onClick={() => void load()}>
            ↻
          </button>
        </main>
      )}
      {screen === "game" && run && <Game key="run" run={run} send={sendRun} onFinished={finished} announce={setAnnouncement} />}
      {screen === "practice" && run && practice && practiceSend.current && (
        <Game
          key="practice"
          run={practiceRun(run, practice)}
          send={practiceSend.current}
          onFinished={() => {
            setPracticeEnded(true);
            setScreen("result");
          }}
          onExit={() => {
            setScreen("result");
            window.scrollTo(0, 0);
          }}
          announce={setAnnouncement}
        />
      )}
      {screen === "result" && run?.result && (
        <Result
          run={run}
          stats={stats}
          challenge={challenge}
          displayName={state?.displayName ?? null}
          practice={practice}
          practiceEnded={practiceEnded}
          busy={busy}
          error={error}
          onPractise={() => void practise()}
        />
      )}

      {screen !== "game" && screen !== "practice" && screen !== "loading" && (
        <footer class="footer">
          <a href="/privacy">{t.footerPrivacy}</a>
          <button class="link" onClick={() => setSettingsOpen(true)}>
            {t.footerData}
          </button>
          <a href="/.well-known/security.txt">{t.footerSecurity}</a>
        </footer>
      )}

      {settingsOpen && (
        <Settings
          onClose={() => {
            setSettingsOpen(false);
            setMutedState(isMuted());
          }}
          calmMotion={calmMotion}
          onCalmMotion={(v) => {
            setCalmMotion(v);
            try {
              localStorage.setItem(MOTION_KEY, v ? "1" : "0");
            } catch {
              /* ignore */
            }
          }}
          onDeleted={() => {
            setRun(null);
            setPractice(null);
            setState((s) => (s ? { ...s, run: null, displayName: null } : s));
            setScreen("home");
          }}
        />
      )}

      <div class="sr-only" aria-live="polite" role="status">
        {announcement}
      </div>
    </div>
  );
}
