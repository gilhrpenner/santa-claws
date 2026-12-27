import type { Cue } from "./effects";

/** From the first word of the introduction until play starts. */
export const COUNTDOWN_MS = 6000;
export const RACE_MS = 30_000;

export type Beat = { at: number; show: string; cue?: Cue };
type Clip = {
  url: string;
  /** Exactly what the recording says. */
  text: string;
  /** How long it stays on screen, in milliseconds. */
  length: number;
  /** Large words, each shown until the next one. */
  beats: Beat[];
};

/**
 * Recordings and their timing, made by scripts/announcer.mjs. A new recording only needs its file
 * and beats here. Clips that play while mics are open must never contain a command, so the
 * 15-second call does not say “left”.
 */
export const clips = {
  intro: {
    url: new URL("./clips/intro.mp3", import.meta.url).href,
    text: "Say left, right, front, back and grab to move your Santa! Good luck! Three! Two! One! Go!",
    length: COUNTDOWN_MS,
    beats: [
      { at: 2790, show: "Good luck!" },
      { at: 3300, show: "3", cue: "count" },
      { at: 4000, show: "2", cue: "count" },
      { at: 4700, show: "1", cue: "count" },
      { at: 5400, show: "Go!", cue: "go" },
    ],
  },
  fifteen: {
    url: new URL("./clips/fifteen.mp3", import.meta.url).href,
    text: "Fifteen seconds!",
    length: 1800,
    beats: [{ at: 0, show: "15 seconds left!" }],
  },
  over: {
    url: new URL("./clips/over.mp3", import.meta.url).href,
    text: "Three! Two! One! Over!",
    length: 4000,
    beats: [
      { at: 0, show: "3" },
      { at: 1000, show: "2" },
      { at: 2000, show: "1" },
      { at: 3000, show: "Over!" },
    ],
  },
} satisfies Record<string, Clip>;
export type ClipName = keyof typeof clips;

/** When the introduction says each command. */
export const spokenAt = [
  ["left", 255],
  ["right", 575],
  ["front", 895],
  ["back", 1215],
  ["grab", 1615],
] as const;

/** A clip, and how many milliseconds into it we are. */
export type Call = { clip: ClipName; at: number };

/** What the announcer says `t` milliseconds after a race starts. Before the start `t` is negative. */
export function raceCall(t: number, raceMs = RACE_MS): Call | null {
  const calls = [
    ["intro", -COUNTDOWN_MS],
    ["fifteen", raceMs - 15_000],
    ["over", raceMs - 3000],
  ] as const;
  for (const [clip, start] of calls) {
    const at = t - start;
    if (at >= 0 && at < clips[clip].length) return { clip, at };
  }
  return null;
}

export function beatAt({ clip, at }: Call): Beat | undefined {
  return (clips[clip].beats as Beat[]).filter((beat) => beat.at <= at).at(-1);
}

const recordings = new Map<ClipName, AudioBuffer>();
const loading = new Map<ClipName, Promise<void>>();

/** Decoded recordings work in any audio context, so muting and unmuting keeps them. */
export function loadClip(name: ClipName) {
  let job = loading.get(name);
  if (!job) {
    job = fetch(clips[name].url)
      .then((response) => {
        if (!response.ok) throw new Error("No recording");
        return response.arrayBuffer();
      })
      .then((bytes) => new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes))
      .then((buffer) => void recordings.set(name, buffer))
      // The countdown works without a voice. The next caller tries again.
      .catch(() => void loading.delete(name));
    loading.set(name, job);
  }
  return job;
}

export const recording = (name: ClipName) => recordings.get(name);

export function preloadAnnouncer() {
  for (const name of Object.keys(clips) as ClipName[]) void loadClip(name);
}
