import type { VoiceMeter } from "../../../shared/contract";
import { STEP_MS } from "./frames";

export const defaults = { room: -65, whisper: -48, talk: -30, scream: -12 };
export type Calibration = typeof defaults;
export type Step = keyof Calibration;

// Ignore a few clicks or leading/trailing quiet steps during setup.
export function reference(step: Step, readings: number[]) {
  const sorted = [...readings].sort((a, b) => a - b);
  const fraction = step === "room" ? 0.65 : 0.9;
  return sorted[Math.floor((sorted.length - 1) * fraction)];
}

export function profile({ room, whisper, talk, scream }: Calibration) {
  const hasWhisper = whisper - room >= 6 && whisper < talk;
  const low = Math.max(room + 6, hasWhisper ? whisper : talk);
  // A loud tutorial in a quiet room should not lock out a much softer call.
  const start = Math.max(room + 4, Math.min(hasWhisper ? room + 10 : low, (room + low) / 2));
  const normal = hasWhisper ? Math.max(low + 2, talk) : low;
  return { hasWhisper, low, start, normal, max: Math.max(normal + 2, scream) };
}

type Range = ReturnType<typeof profile>;
type Change = { kind: "start" | "level"; level: number } | { kind: "end" };
type Measurement = { meter: VoiceMeter; change?: Change };

function level(db: number, range: Range, previous: number) {
  const { low, normal, max, hasWhisper } = range;
  // Map the normal voice to the middle even for a very asymmetric range.
  const value = !hasWhisper ? 4 * (db - low) / (max - low)
    : db < normal ? 2 * (db - low) / (normal - low)
    : 2 + 2 * (db - normal) / (max - normal);
  const priorStep = previous * 5 - 1;
  if (previous && Math.abs(value - priorStep) < 0.62) return previous;
  return (1 + Math.min(4, Math.max(0, Math.round(value)))) / 5;
}

export const quiet = { label: "quiet", level: 0 } as const;
export class Loudness {
  range: Range;
  private age = 0;
  private peak = -Infinity;
  private trough = -Infinity;
  private falling = 0;
  private silent = 0;
  private calibratedMax: number;
  private sent = 0;
  private pendingPeak = 0;
  private last = 0;
  private current = 0;

  constructor(calibration = defaults) {
    this.range = profile(calibration);
    this.calibratedMax = this.range.max;
  }

  /** True between yells. */
  get idle() {
    return !this.age;
  }

  retune(calibration: Calibration) {
    this.range = profile(calibration);
    this.calibratedMax = this.range.max;
  }

  reset() {
    this.age = this.falling = this.silent = this.sent = this.pendingPeak = this.last = this.current = 0;
    this.trough = this.peak = -Infinity;
  }

  /** `other` is how loud something else in the room may be. It never starts a yell. */
  step(db: number, other = -Infinity, deciding = false): Measurement {
    const range = this.range;
    if (!this.age) {
      this.trough = Math.min(this.trough, db);
      if (db < Math.max(range.start, other) || db - this.trough < 6) return { meter: quiet };
      // A single shout must not compress the rest of the player's turn.
      range.max = this.calibratedMax;
    }
    this.age += STEP_MS;
    this.peak = Math.max(this.peak, db);
    range.max = Math.max(range.max, db);
    this.silent = db < range.start ? this.silent + STEP_MS : 0;
    // A game effect above the room floor can otherwise hold the gate open
    // between soft calls. Still require a real drop from the player's peak.
    const drop = db < other ? 6 : 12;
    this.falling = db <= this.peak - drop ? this.falling + STEP_MS : 0;
    // Keep weak consonants with their vowel. Card choices need enough time
    // for pauses between words, even after a much louder first syllable.
    const ended = deciding
      ? this.silent >= 400 || this.falling >= 600
      : this.silent >= 100 || this.falling >= 160;
    if (this.age >= 120 && ended) {
      this.reset();
      this.trough = db;
      return { meter: quiet, change: { kind: "end" } };
    }

    this.current = level(db, range, this.current);
    const meter: VoiceMeter = {
      level: this.current,
      label: this.current >= 0.8 ? "scream"
        : range.hasWhisper && this.current <= 0.4 ? "whisper" : "talk",
    };
    const elapsed = this.age - this.last;
    // Keep a brief vowel peak even when it falls between two input updates.
    if (this.current > this.sent) this.pendingPeak = Math.max(this.pendingPeak, this.current);
    const due = this.pendingPeak ? elapsed >= 80 : elapsed >= 250 && this.sent !== this.current;
    if (!this.sent || due || elapsed >= 500) {
      const next = this.pendingPeak || this.current;
      this.pendingPeak = 0;
      const change: Change = { kind: this.sent ? "level" : "start", level: next };
      this.sent = next;
      this.last = this.age;
      return { meter, change };
    }
    return { meter };
  }
}
