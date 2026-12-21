import { useEffect, useRef } from "preact/hooks";
import type { JSX } from "preact";

/** A hand-drawn wavy wick across the screen. `progress` 0..1 is how much has burned. */
const PATH = "M8 34 C 40 6, 70 58, 104 30 S 168 6, 200 32 S 262 58, 292 28 S 344 8, 352 30";

export function Fuse(props: { progressRef: { current: number }; lit: boolean }): JSX.Element {
  const burned = useRef<SVGPathElement>(null);
  const spark = useRef<SVGGElement>(null);
  const rope = useRef<SVGPathElement>(null);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const p = rope.current;
      if (p && burned.current && spark.current) {
        const len = p.getTotalLength();
        const progress = Math.min(1, Math.max(0, props.progressRef.current));
        const at = len * progress;
        // Remaining rope: from the spark to the end.
        p.style.strokeDasharray = `0 ${at} ${len}`;
        burned.current.style.strokeDasharray = `${at} ${len}`;
        const pt = p.getPointAtLength(at);
        spark.current.style.transform = `translate(${pt.x}px, ${pt.y}px)`;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <svg class={`fuse ${props.lit ? "lit" : ""}`} viewBox="0 0 360 64" preserveAspectRatio="none" aria-hidden="true">
      <path ref={burned} d={PATH} class="fuse-burned" />
      <path d={PATH} class="fuse-shadow" />
      <path ref={rope} d={PATH} class="fuse-rope" />
      <path d={PATH} class="fuse-braid" style={{ strokeDasharray: "3 5" }} />
      <g ref={spark} class="spark">
        <circle r="11" class="spark-glow" />
        <circle r="5" class="spark-core" />
        <path d="M0 0 L-10 -12 M0 0 L12 -9 M0 0 L9 12 M0 0 L-12 7 M0 0 L1 -15" class="spark-rays" />
      </g>
    </svg>
  );
}
