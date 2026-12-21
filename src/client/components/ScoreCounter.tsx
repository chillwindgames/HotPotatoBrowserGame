import { useEffect, useRef, useState } from "preact/hooks";
import { formatPoints } from "../../shared/share.ts";

/** Counts up to `value` so the score feels like it is building. */
export function ScoreCounter(props: { value: number; durationMs?: number; class?: string }) {
  const [shown, setShown] = useState(props.value);
  const from = useRef(props.value);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    const b = props.value;
    const dur = props.durationMs ?? 700;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / dur);
      const eased = 1 - (1 - k) ** 3;
      setShown(Math.round(a + (b - a) * eased));
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = b;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      from.current = b;
    };
  }, [props.value]);
  return <span class={props.class}>{formatPoints(shown)}</span>;
}
