import { useEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";

/** A hand-drawn wavy wick across the screen. */
const PATH = "M8 34 C 40 6, 70 58, 104 30 S 168 6, 200 32 S 262 58, 292 28 S 344 8, 352 30";
/** Points along the wick, measured once, so drawing a frame needs no layout work. */
const SAMPLES = 240;
/** The wick creeps about 24 px a second, so 12 frames a second (2 px steps) look smooth and cost little. */
const FRAME_MS = 83;

/**
 * `progress()` returns how much has burned, 0..1. The wick redraws at most 12 times a
 * second and stops redrawing while unlit or when the tab is hidden, to keep CPU use low.
 */
export function Fuse(props: { progress: () => number; lit: boolean }): JSX.Element {
  const burned = useRef<SVGPathElement>(null);
  const spark = useRef<SVGGElement>(null);
  const rope = useRef<SVGPathElement>(null);
  const progress = useRef(props.progress);
  progress.current = props.progress;

  useEffect(() => {
    const p = rope.current;
    if (!p || !burned.current || !spark.current) return;
    const len = p.getTotalLength();
    const points = Array.from({ length: SAMPLES + 1 }, (_, i) => p.getPointAtLength((len * i) / SAMPLES));
    let raf = 0;
    let last = -Infinity;
    let lastAt = -1;
    const paint = () => {
      const k = Math.min(1, Math.max(0, progress.current()));
      const i = Math.round(k * SAMPLES);
      if (i === lastAt) return;
      lastAt = i;
      const at = (len * i) / SAMPLES;
      p.style.strokeDasharray = `0 ${at} ${len}`;
      burned.current!.style.strokeDasharray = `${at} ${len}`;
      const pt = points[i]!;
      spark.current!.setAttribute("transform", `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)})`);
    };
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < FRAME_MS) return;
      last = t;
      paint();
    };
    paint();
    if (props.lit) raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [props.lit]);

  return (
    <svg class={`fuse ${props.lit ? "lit" : ""}`} viewBox="0 0 360 64" preserveAspectRatio="none" aria-hidden="true">
      <path ref={burned} d={PATH} class="fuse-burned" />
      <path d={PATH} class="fuse-shadow" />
      <path ref={rope} d={PATH} class="fuse-rope" />
      <path d={PATH} class="fuse-braid" style={{ strokeDasharray: "3 5" }} />
      <g ref={spark} class="spark">
        <circle r="10" class="spark-glow" />
        <circle r="5" class="spark-core" />
        <path d="M0 0 L-10 -12 M0 0 L12 -9 M0 0 L9 12 M0 0 L-12 7 M0 0 L1 -15" class="spark-rays" />
      </g>
    </svg>
  );
}
