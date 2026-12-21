/**
 * All sounds are synthesised with the Web Audio API, so there are no audio
 * files to download. Audio starts on the first tap, as mobile browsers require.
 */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;
let sizzle: { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
let noiseBuffer: AudioBuffer | null = null;

const MUTE_KEY = "hp_muted";

export function loadSoundPref(): boolean {
  try {
    muted = localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    muted = false;
  }
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  try {
    localStorage.setItem(MUTE_KEY, value ? "1" : "0");
  } catch {
    /* storage may be blocked; the toggle still works for this visit */
  }
  if (master && ctx) master.gain.setTargetAtTime(value ? 0 : 0.8, ctx.currentTime, 0.02);
}

export function isMuted(): boolean {
  return muted;
}

/** Call from a user gesture (tap or key press). */
export function unlockAudio(): void {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(ctx.destination);
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") void ctx.resume();
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, vol: number, endFreq?: number): void {
  if (!ctx || !master) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(vol, start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(master);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

function noise(start: number, dur: number, vol: number, filterType: BiquadFilterType, f0: number, f1: number): void {
  if (!ctx || !master || !noiseBuffer) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(f0, start);
  filter.frequency.exponentialRampToValueAtTime(f1, start + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, start);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(filter).connect(g).connect(master);
  src.start(start);
  src.stop(start + dur + 0.05);
}

const now = () => ctx?.currentTime ?? 0;

export const sfx = {
  tick(urgent: boolean) {
    tone(urgent ? 1400 : 900, now(), 0.05, "square", urgent ? 0.12 : 0.06);
  },
  correct() {
    const t = now();
    tone(660, t, 0.12, "triangle", 0.3);
    tone(990, t + 0.08, 0.2, "triangle", 0.3);
    noise(t, 0.35, 0.25, "bandpass", 600, 3000); // whoosh
  },
  wrong() {
    const t = now();
    tone(150, t, 0.22, "sawtooth", 0.18, 110);
  },
  nearMiss() {
    const t = now();
    tone(520, t, 0.1, "sine", 0.2);
    tone(620, t + 0.1, 0.12, "sine", 0.2);
  },
  boom() {
    const t = now();
    noise(t, 1.4, 0.9, "lowpass", 4000, 60);
    tone(140, t, 1.0, "sine", 0.9, 32);
    tone(70, t + 0.05, 1.2, "triangle", 0.5, 25);
  },
  perfect() {
    const t = now();
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, t + i * 0.09, 0.35, "triangle", 0.25));
  },
  click() {
    tone(500, now(), 0.04, "sine", 0.1);
  },
};

/** A crackling fuse that gets louder and brighter with `heat` (0..1). */
export function startSizzle(heat: number): void {
  if (!ctx || !master || !noiseBuffer) return;
  if (!sizzle) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master);
    src.start();
    sizzle = { src, gain, filter };
  }
  sizzle.filter.frequency.setTargetAtTime(5000 - heat * 2500, ctx.currentTime, 0.1);
  sizzle.gain.gain.setTargetAtTime(0.03 + heat * 0.07, ctx.currentTime, 0.1);
}

export function stopSizzle(): void {
  if (!sizzle || !ctx) return;
  // Fade out, then end the loop: a silent loop would keep using the processor.
  sizzle.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
  sizzle.src.stop(ctx.currentTime + 0.4);
  sizzle = null;
}

/** Puts the audio engine to sleep once a run is over. `unlockAudio` wakes it on the next tap. */
export function restAudio(): void {
  if (ctx?.state === "running") void ctx.suspend();
}

export function vibrate(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}
