import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../api.ts";
import { isMuted, setMuted } from "../sound.ts";
import { t } from "../strings.ts";

export const MOTION_KEY = "hp_calm_motion";
export const THEME_KEY = "hp_theme";

export function isLightTheme(): boolean {
  return document.documentElement.getAttribute("data-theme") === "light";
}

/** Dark is the default; only an explicit choice switches to light. */
export function applyTheme(light: boolean, remember = true): void {
  const root = document.documentElement;
  if (light) root.setAttribute("data-theme", "light");
  else root.removeAttribute("data-theme");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#fff4e0" : "#16100c");
  if (!remember) return;
  try {
    if (light) localStorage.setItem(THEME_KEY, "light");
    else localStorage.removeItem(THEME_KEY);
  } catch {
    /* ignore */
  }
}

export function loadCalmMotion(): boolean {
  try {
    const v = localStorage.getItem(MOTION_KEY);
    if (v !== null) return v === "1";
  } catch {
    /* ignore */
  }
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function Settings(props: { onClose: () => void; calmMotion: boolean; onCalmMotion: (v: boolean) => void; onDeleted: () => void }) {
  const [muted, setMutedState] = useState(isMuted());
  const [light, setLight] = useState(isLightTheme());
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    const onCancel = (e: Event) => {
      e.preventDefault();
      props.onClose();
    };
    d?.addEventListener("cancel", onCancel);
    return () => d?.removeEventListener("cancel", onCancel);
  }, []);

  async function remove() {
    try {
      await api("DELETE", "/api/me");
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* ignore */
      }
      applyTheme(false, false);
      setLight(false);
      setMsg(t.deleted);
      setConfirming(false);
      props.onDeleted();
    } catch {
      setMsg(t.error);
    }
  }

  return (
    <dialog ref={dialog} class="sheet" aria-labelledby="settings-title">
      <div class="sheet-head">
        <h2 id="settings-title">{t.settings}</h2>
        <button class="btn small ghost" onClick={props.onClose} aria-label={t.close}>
          ✕
        </button>
      </div>
      <label class="toggle">
        <input
          type="checkbox"
          checked={!muted}
          onChange={(e) => {
            const on = (e.target as HTMLInputElement).checked;
            setMuted(!on);
            setMutedState(!on);
          }}
        />
        <span>{t.sound}</span>
      </label>
      <label class="toggle">
        <input
          type="checkbox"
          checked={props.calmMotion}
          onChange={(e) => props.onCalmMotion((e.target as HTMLInputElement).checked)}
        />
        <span>{t.motion}</span>
      </label>
      <label class="toggle">
        <input
          type="checkbox"
          checked={light}
          onChange={(e) => {
            const on = (e.target as HTMLInputElement).checked;
            applyTheme(on);
            setLight(on);
          }}
        />
        <span>{t.lightTheme}</span>
      </label>

      <h3>{t.yourData}</h3>
      <p class="muted">{t.yourDataIntro}</p>
      <div class="row wrap">
        <a class="btn small" href="/api/me" download="spudfuse-my-data.json">
          {t.download}
        </a>
        {!confirming ? (
          <button class="btn small danger" onClick={() => setConfirming(true)}>
            {t.deleteData}
          </button>
        ) : (
          <span class="confirm-delete">
            <span>{t.deleteConfirm}</span>
            <button class="btn small danger" onClick={() => void remove()}>
              {t.deleteYes}
            </button>
            <button class="btn small ghost" onClick={() => setConfirming(false)}>
              {t.no}
            </button>
          </span>
        )}
      </div>
      {msg && (
        <p class="form-msg" role="status">
          {msg}
        </p>
      )}
      <p class="muted small">
        <a href="/privacy">{t.privacy}</a> · {t.contact}
      </p>
    </dialog>
  );
}
