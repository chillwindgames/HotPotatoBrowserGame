import type { JSX } from "preact";

export type Mood = "calm" | "nervous" | "panicked" | "cooled";

const ART: Record<Mood, string> = {
  calm: "/art/calm.webp",
  nervous: "/art/nervous.webp",
  panicked: "/art/panicked.webp",
  cooled: "/art/cooled.webp",
};

const ALT: Record<Mood, string> = {
  calm: "A calm cartoon potato with a fuse on its head",
  nervous: "A nervous, sweating cartoon potato",
  panicked: "A panicking cartoon potato with its fuse burning",
  cooled: "A relieved potato in sunglasses, its fuse snuffed out",
};

/** Mood from round (difficulty) and the share of fuse left. */
export function moodFor(round: number, fuseLeft: number): Mood {
  if (fuseLeft < 0.25 || round >= 8) return "panicked";
  if (fuseLeft < 0.55 || round >= 4) return "nervous";
  return "calm";
}

export function Potato(props: { mood: Mood; className?: string; size?: number }): JSX.Element {
  const size = props.size ?? 220;
  return (
    <div class={`potato ${props.className ?? ""}`} data-mood={props.mood}>
      {(["calm", "nervous", "panicked", "cooled"] as Mood[]).map((m) => (
        <img
          key={m}
          src={ART[m]}
          alt={m === props.mood ? ALT[m] : ""}
          aria-hidden={m === props.mood ? undefined : "true"}
          class={m === props.mood ? "on" : ""}
          width={size}
          height={size}
          decoding="async"
          draggable={false}
        />
      ))}
    </div>
  );
}
