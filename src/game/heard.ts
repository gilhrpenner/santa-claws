import type { Heard, Word } from "../../shared/contract";

export type Shout = { key: string; text: string; word: Word | null; level: number; leaving: boolean };

const SHOWN = 4;
const LETTERS = 14;
const MS = 1500;
const LEAVE_MS = 250;

/** The last few words from the mic. They live here for a moment and nowhere else. */
export class HeardFeed {
  private yells: { heard: Heard; leaving: boolean; timer: ReturnType<typeof setTimeout> }[] = [];
  private listeners = new Set<(heard?: Heard) => void>();
  private shouts: readonly Shout[] = [];

  hear(heard: Heard) {
    this.drop(heard.id);
    const yell = { heard, leaving: false, timer: setTimeout(() => {
      yell.leaving = true;
      yell.timer = setTimeout(() => {
        this.drop(heard.id);
        this.update();
      }, LEAVE_MS);
      this.update();
    }, MS) };
    this.yells.push(yell);
    this.yells.sort((a, b) => a.heard.id - b.heard.id);
    this.update(heard);
  }

  clear() {
    for (const { timer } of this.yells) clearTimeout(timer);
    this.yells = [];
    this.update();
  }

  private drop(id: number) {
    this.yells = this.yells.filter(({ heard, timer }) => {
      if (heard.id !== id) return true;
      clearTimeout(timer);
      return false;
    });
  }

  private update(heard?: Heard) {
    this.shouts = this.yells
      .flatMap(({ heard, leaving }) =>
        heard.words.map(({ text, word }, i) => ({
          key: heard.id + "-" + i,
          text: text.slice(0, LETTERS),
          word,
          level: heard.level,
          leaving,
        })),
      )
      .slice(-SHOWN);
    for (const listener of this.listeners) listener(heard);
  }

  subscribe = (listener: (heard?: Heard) => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get = () => this.shouts;
}

/** From a calm word to a scream. */
export function heat(level: number) {
  return level > 0.9 ? "red" : level > 0.7 ? "orange" : level > 0.5 ? "yellow" : "green";
}
