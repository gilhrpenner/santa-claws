import type { Word } from "../../shared/contract";
import { reference, type Calibration } from "./loudness";
import { tutorialWords } from "./words";

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Decibels. */
const CALM = 8;
const SCREAM = 8;

export function voiceRange(voice: number, room: number): Calibration {
  const talk = clamp(voice, -54, -12);
  const quiet = clamp(room, -85, talk - 14);
  return {
    room: quiet,
    whisper: Math.max(talk - CALM, quiet + 6),
    talk,
    scream: talk + SCREAM,
  };
}

/** The short round of commands before play. Keeps no audio. */
export class WarmUp {
  private yells = new Map<number, number[]>();
  private said = new Map<Word, number>();
  private quiet: number[] = [];

  /** One 20 ms reading, with the yell it belongs to. */
  read(db: number, yell?: number) {
    if (yell === undefined) {
      this.quiet.push(db);
      if (this.quiet.length > 500) this.quiet.shift();
      return;
    }
    const readings = this.yells.get(yell);
    if (!readings) this.yells.set(yell, [db]);
    else if (readings.length < 150) readings.push(db);
  }

  word(yell: number, word: Word) {
    this.said.set(word, yell);
  }

  get done() {
    return tutorialWords.every((word) => this.said.has(word));
  }

  private get room() {
    return this.quiet.length >= 10 ? reference("room", this.quiet) : -65;
  }

  /** Sensitive enough to notice a soft voice, whatever the microphone's gain. */
  get listening(): Calibration {
    const room = clamp(this.room, -80, -46);
    return { room, whisper: room + 10, talk: room + 28, scream: Math.max(room + 44, -12) };
  }

  get result(): Calibration | undefined {
    const words = [...new Set(this.said.values())].flatMap((yell) => {
      const readings = this.yells.get(yell) ?? [];
      return readings.length >= 4 ? [reference("talk", readings)] : [];
    });
    // One continuous call can teach every command. Use its level once.
    if (words.length >= 2 || (this.done && words.length)) return voiceRange(median(words), this.room);
  }
}
