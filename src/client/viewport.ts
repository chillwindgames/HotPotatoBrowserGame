/**
 * Keeps the game inside the part of the screen the player can actually see.
 *
 * An iPhone does not shrink the page when its on-screen keyboard opens: the
 * keyboard covers the bottom of the page, and Safari scrolls the page up to
 * keep the answer box in view, which pushed the category off the top of the
 * screen. While the keyboard is open, the app is pinned to the visible area
 * (the visual viewport, `--vv-top` and `--vv-height`). Android resizes the
 * page instead (`interactive-widget=resizes-content` in index.html), which
 * the same code sees as a short screen.
 *
 * Classes on <html>, used by styles.css:
 * - `keyboard-open`: an on-screen keyboard covers part of the page.
 * - `short-screen` / `tiny-screen`: at most 560px / 340px of height is visible
 *   (keyboard, phone turned sideways, or a zoomed page).
 * `--vis-h` is the visible height in pixels, for sizing the drawings.
 *
 * It only runs when the screen changes (resize and scroll events, at most
 * once a frame), so it costs nothing while a round is being played.
 */

/** Less than this much hidden at the bottom is browser chrome, not a keyboard. */
const KEYBOARD_MIN_PX = 100;
export const SHORT_SCREEN_PX = 560;
export const TINY_SCREEN_PX = 340;

export interface ViewportState {
  keyboard: boolean;
  /** Height the player can see, in CSS pixels. */
  visible: number;
  top: number;
}

/** Works out what the player can see, from the layout height and the visual viewport. */
export function viewportState(
  layoutHeight: number,
  vv: { height: number; offsetTop: number; scale: number } | null,
): ViewportState {
  // A pinch-zoomed page also has a small visual viewport; that is not a keyboard.
  const zoomed = vv !== null && Math.abs(vv.scale - 1) > 0.05;
  const keyboard = vv !== null && !zoomed && layoutHeight - vv.height > KEYBOARD_MIN_PX;
  return {
    keyboard,
    visible: Math.round(keyboard ? vv!.height : layoutHeight),
    top: keyboard ? Math.round(vv!.offsetTop) : 0,
  };
}

export function watchViewport(root: HTMLElement = document.documentElement): () => void {
  const vv = window.visualViewport ?? null;
  let queued = false;
  const update = () => {
    queued = false;
    const s = viewportState(root.clientHeight, vv);
    root.classList.toggle("keyboard-open", s.keyboard);
    root.classList.toggle("short-screen", s.visible <= SHORT_SCREEN_PX);
    root.classList.toggle("tiny-screen", s.visible <= TINY_SCREEN_PX);
    // CSSOM writes, which the Content Security Policy allows (no inline style attributes).
    root.style.setProperty("--vis-h", `${s.visible}px`);
    root.style.setProperty("--vv-top", `${s.top}px`);
    root.style.setProperty("--vv-height", `${s.visible}px`);
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };
  update();
  window.addEventListener("resize", schedule);
  vv?.addEventListener("resize", schedule);
  vv?.addEventListener("scroll", schedule);
  return () => {
    window.removeEventListener("resize", schedule);
    vv?.removeEventListener("resize", schedule);
    vv?.removeEventListener("scroll", schedule);
  };
}
