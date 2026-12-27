import type { Heard, HeardWord, Word, YellEvent } from "../../shared/contract";
import { decision, listen, type Decision } from "./words";

export type TurnMessage = { turn_order: number; transcript: string; end_of_turn: boolean };
/** Warm-up collects words without producing game impulses. */
export type GameTurn = { turnId: string; followUpGrab: boolean; every?: boolean; deciding?: boolean };
export type Signal =
  | { kind: "socket"; socket: number }
  | ({ kind: "turn" } & GameTurn)
  | { kind: "leave" | "end" | "tick" }
  | { kind: "start" | "level"; level: number }
  | ({ kind: "message"; socket: number } & TurnMessage)
  | { kind: "rejected"; yell: number; word: Word };

export type Effect =
  | YellEvent
  | { kind: "decision"; choice: Decision }
  | ({ kind: "heard" } & Heard)
  | { kind: "silence"; on: boolean }
  | { kind: "ForceEndpoint" | "resync" | "reconnect" };

type Yell = {
  id: number;
  peak: number;
  turn: GameTurn;
  first?: Word;
  pulses: number;
  said: Entry[];
  grabbed: boolean;
  retried: Set<Word>;
};
type Entry = {
  id: number;
  at: number;
  mode: "yell" | "discard";
  consumed: number;
  incomplete?: boolean;
  yell?: Yell;
  sent?: number;
  words?: HeardWord[];
};

// All times are monotonic milliseconds supplied by the caller. Reserve the tail
// when audio opens so even a partial *before* ForceEndpoint has a FIFO owner.
export class Matcher {
  private socket = 0;
  private turn?: GameTurn;
  private active?: Yell;
  private serial = 0;
  private entries = 0;
  private pending: Entry[] = [];
  private order = 0;
  private drainingSince?: number;
  private effects: Effect[] = [];
  private endpointMs: number;

  constructor(endpointMs = 700) {
    this.endpointMs = endpointMs;
  }

  get queue() {
    return this.pending.map(entry => entry.mode);
  }

  get betweenYells() {
    return !this.active && this.drainingSince === undefined;
  }

  private get open() {
    const tail = this.pending.at(-1);
    return tail?.sent === undefined ? tail : undefined;
  }

  private add(now: number, mode: Entry["mode"], yell?: Yell) {
    const entry: Entry = { id: ++this.entries, at: now, mode, yell, consumed: 0 };
    this.pending.push(entry);
    yell?.said.push(entry);
    return entry;
  }

  private show({ id, yell, words }: Entry) {
    if (yell && words?.length) this.effects.push({ kind: "heard", id, yell: yell.id, words, level: yell.peak });
  }

  private force(entry: Entry, now: number) {
    entry.sent = now;
    this.effects.push({ kind: "ForceEndpoint" });
  }

  private end(now: number) {
    if (this.active) this.effects.push({ kind: "end", yell: this.active.id });
    this.active = undefined;
    if (this.open) {
      this.force(this.open, now);
      this.effects.push({ kind: "silence", on: true });
    }
  }

  private discard(now: number) {
    this.end(now);
    for (const entry of this.pending) entry.mode = "discard";
  }

  private resync(now: number) {
    if (this.drainingSince !== undefined) return;
    this.drainingSince = now;
    this.effects.push({ kind: "resync" });
    this.discard(now);
    // An unsolicited final can race our endpoint. Demand a fresh boundary,
    // even when there was no local yell, before accepting more commands.
    if (!this.pending.length) {
      this.force(this.add(now, "discard"), now);
    }
  }

  private receive(now: number, message: TurnMessage) {
    const head = this.pending[0];
    const final = message.end_of_turn;
    const unexpected = !head || (final && head.sent === undefined);
    if (message.turn_order !== this.order || unexpected) this.resync(now);
    this.order = message.turn_order + Number(final);
    if (unexpected) return;

    const yell = head.yell;
    if (head.mode !== "discard" && yell && yell.turn === this.turn) {
      if (yell.turn.deciding) {
        const choice = final && decision(message.transcript);
        if (choice) this.effects.push({ kind: "decision", choice });
      } else this.commands(head, yell, message);
    }
    if (final) {
      this.pending.shift();
      if (!this.pending.length) this.drainingSince = undefined;
    }
  }

  private commands(head: Entry, yell: Yell, message: TurnMessage) {
    const { commands, heard, incomplete } = listen(message.transcript, message.end_of_turn);
    head.incomplete = incomplete;
    // Partials are cumulative. Only newly appended positions are new shoves.
    // A corrected spelling in an already consumed position must not fire again.
    for (const [position, word] of commands.entries()) {
      if (position < head.consumed && word !== "grab") continue;
      if (yell.grabbed && word !== "grab") break;
      if (word === "grab") {
        if (!yell.turn.followUpGrab) continue;
        if (!yell.turn.every) yell.grabbed = true;
      }
      yell.first ??= word;
      const pulse = word === "grab" || yell.turn.every ? 0 : yell.pulses++;
      this.effects.push({ kind: "word", yell: yell.id, word, ...(pulse ? { pulse } : {}) });
    }
    head.consumed = Math.max(head.consumed, commands.length);
    const words = heard.map((item) =>
      item.word === "grab" && !yell.turn.followUpGrab ? { ...item, word: null } : item,
    );
    // A command that already moved him stays on screen, whatever the final says.
    if (words.some((item) => item.word) || !head.words?.some((item) => item.word)) {
      const changed = words.map((item) => item.text).join() !== head.words?.map((item) => item.text).join();
      head.words = words;
      if (changed) this.show(head);
    }
  }

  dispatch(now: number, signal: Signal): Effect[] {
    this.effects = [];
    if (signal.kind === "socket") {
      if (this.active) this.effects.push({ kind: "end", yell: this.active.id }, { kind: "silence", on: true });
      this.active = undefined;
      this.socket = signal.socket;
      this.order = 0;
      this.pending = [];
      this.drainingSince = undefined;
      return this.effects;
    }
    if (signal.kind === "message" && signal.socket !== this.socket) return [];
    if (signal.kind === "turn" || signal.kind === "leave") {
      this.discard(now);
      this.turn = signal.kind === "turn" ? signal : undefined;
      return this.effects;
    }

    for (const entry of this.pending) {
      if (entry.sent === undefined) continue;
      const age = now - entry.sent;
      if (age >= 1200) entry.mode = "discard";
      if (age > 3000) this.resync(now);
    }
    if (this.drainingSince !== undefined && now - this.drainingSince >= 1000) {
      this.effects.push({ kind: "reconnect" });
      return this.effects;
    }

    const yell = this.active;
    // A final already in our inbox cannot be the reply to a force we are
    // about to send, even when both land exactly on the deadline.
    const open = this.open;
    if (yell && open?.mode === "yell" && signal.kind !== "end" && signal.kind !== "message") {
      const age = now - open.at;
      if (yell.turn.deciding) {
        // Never split a choice mid-sentence. Mute prolonged background
        // sound until the detector sees a pause.
        if (age >= 4000) {
          open.mode = "discard";
          this.force(open, now);
          this.effects.push({ kind: "silence", on: true });
        }
      } else if (age >= this.endpointMs + (open.incomplete ? 300 : 0)) {
        // Give an unfinished word like "gra…" time to land before forcing
        // a split. An actual pause still ends the yell immediately.
        this.force(open, now);
        this.add(now, "yell", yell);
      }
    }
    switch (signal.kind) {
      case "start":
        if (!this.turn || yell || this.drainingSince !== undefined) break;
        this.active = {
          id: ++this.serial, pulses: 0, peak: signal.level, turn: this.turn, said: [], grabbed: false,
          retried: new Set(),
        };
        this.add(now, "yell", this.active);
        this.effects.push({ kind: "hold", yell: this.serial, level: signal.level }, { kind: "silence", on: false });
        break;
      case "level":
        if (!yell) break;
        this.effects.push({ kind: "hold", yell: yell.id, level: signal.level });
        if (signal.level > yell.peak) {
          yell.peak = signal.level;
          for (const entry of yell.said) this.show(entry);
        }
        break;
      case "end":
        this.end(now);
        break;
      case "message":
        this.receive(now, signal);
        break;
      case "rejected":
        if (yell?.id === signal.yell && !yell.retried.has(signal.word) &&
            (yell.first === signal.word || (signal.word === "grab" && yell.grabbed))) {
          yell.retried.add(signal.word);
          this.effects.push({ kind: "word", yell: yell.id, word: signal.word });
        }
        break;
    }
    return this.effects;
  }
}
