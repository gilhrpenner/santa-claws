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
  const start = Math.max(room + 4, (room + low) / 2);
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
  readonly range: Range;
  private age = 0;
  private peak = -Infinity;
  private trough = -Infinity;
  private falling = 0;
  private sent = 0;
  private last = 0;
  private current = 0;

  constructor(calibration = defaults) {
    this.range = profile(calibration);
  }

  reset() {
    this.age = this.falling = this.sent = this.last = this.current = 0;
    this.trough = this.peak = -Infinity;
  }

  step(db: number): Measurement {
    const range = this.range;
    if (!this.age) {
      this.trough = Math.min(this.trough, db);
      if (db < range.start || db - this.trough < 6) return { meter: quiet };
    }
    this.age += STEP_MS;
    this.peak = Math.max(this.peak, db);
    range.max = Math.max(range.max, db);
    this.falling = db < range.start || db <= this.peak - 12 ? this.falling + STEP_MS : 0;
    if (this.age >= 120 && this.falling >= 80) {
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
    if (!this.sent || (elapsed >= 250 && this.sent !== this.current) || elapsed >= 500) {
      const change: Change = { kind: this.sent ? "level" : "start", level: this.current };
      this.sent = this.current;
      this.last = this.age;
      return { meter, change };
    }
    return { meter };
  }
}
