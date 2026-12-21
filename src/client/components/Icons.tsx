/** Small hand-inked icons (wobbly strokes on purpose). */
export function SpeakerIcon(props: { muted: boolean }) {
  return (
    <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true" class="ink-icon">
      <path d="M5 12.5 L11 12 L18 5.5 L18.5 26.5 L11 20.5 L5.5 20 Z" />
      {props.muted ? (
        <path d="M22 11.5 L29 20.5 M29 11 L22.5 20" />
      ) : (
        <path d="M22 11 C 25 13.5, 25 18.5, 22.5 21 M25.5 7.5 C 31 12, 30.5 20.5, 25.5 24.5" />
      )}
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true" class="ink-icon">
      <path d="M16 4.5 L18.5 4.8 L19.3 8.4 L22.4 9.9 L25.6 8 L27.6 10.5 L25.8 13.6 L26.7 16.8 L29.6 18.4 L28.9 21.2 L25.5 21.6 L23.6 24.4 L24.4 27.8 L21.6 29 L19.4 26.3 L16 26.5 L13.2 29.2 L10.6 27.9 L11.1 24.4 L8.7 22.2 L5.2 22.5 L4.3 19.6 L7.3 17.7 L7.2 14.4 L4.6 12.1 L5.9 9.5 L9.4 10 L11.8 7.7 L11.6 4.6 Z" />
      <circle cx="16.2" cy="16.6" r="4.2" />
    </svg>
  );
}
