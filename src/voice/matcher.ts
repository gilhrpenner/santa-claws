import type { Word, YellEvent } from "../../shared/contract";
import { commands } from "./words";

export type TurnMessage = { turn_order: number; transcript: string; end_of_turn: boolean };
export type GameTurn = { turnId: string; followUpGrab: boolean };
export type Signal =
  | { kind: "socket"; socket: number }
  | ({ kind: "turn" } & GameTurn)
  | { kind: "leave" | "end" | "tick" }
  | { kind: "start" | "level"; level: number }
  | ({ kind: "message"; socket: number } & TurnMessage)
  | { kind: "rejected"; yell: number; word: Word };

export type Effect =
  | YellEvent
  | { kind: "silence"; on: boolean }
  | { kind: "ForceEndpoint" | "resync" | "reconnect" };

type Yell = {
  id: number;
  start: number;
  turn: GameTurn;
  first?: Word;
  grabbed: boolean;
  retried: Set<Word>;
};
type Entry = { mode: "yell" | "grab-only" | "discard"; yell?: Yell; sent?: number };

// All times are monotonic milliseconds supplied by the caller. Reserve the tail
// when audio opens so even a partial *before* ForceEndpoint has a FIFO owner.
export class Matcher {
  private socket = 0;
  private turn?: GameTurn;
  private active?: Yell;
  private serial = 0;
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
      const boundary: Entry = { mode: "discard" };
      this.pending.push(boundary);
      this.force(boundary, now);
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
      for (const word of commands(message.transcript, final)) {
        if (yell.grabbed) break;
        if (word === "grab") {
          if (!yell.turn.followUpGrab) continue;
          yell.grabbed = true;
        } else if (head.mode === "grab-only" || yell.first) continue;
        yell.first ??= word;
        this.effects.push({ kind: "word", yell: yell.id, word });
      }
    }
    if (final) {
      this.pending.shift();
      if (!this.pending.length) this.drainingSince = undefined;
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
      if (age >= 1200 && (entry.mode === "grab-only" || !entry.yell?.first)) entry.mode = "discard";
      if (age > 3000) this.resync(now);
    }
    if (this.drainingSince !== undefined && now - this.drainingSince >= 1000) {
      this.effects.push({ kind: "reconnect" });
      return this.effects;
    }

    const yell = this.active;
    // A final already in our inbox cannot be the reply to a force we are
    // about to send, even when both land exactly on the deadline.
    if (yell && this.open?.mode === "yell" && signal.kind !== "end" && signal.kind !== "message"
        && now - yell.start >= this.endpointMs) {
      this.force(this.open, now);
      if (yell.turn.followUpGrab) this.pending.push({ mode: "grab-only", yell });
      else this.effects.push({ kind: "silence", on: true });
    }
    switch (signal.kind) {
      case "start":
        if (!this.turn || yell || this.drainingSince !== undefined) break;
        this.active = { id: ++this.serial, start: now, turn: this.turn, grabbed: false, retried: new Set() };
        this.pending.push({ mode: "yell", yell: this.active });
        this.effects.push({ kind: "hold", yell: this.serial, level: signal.level }, { kind: "silence", on: false });
        break;
      case "level":
        if (yell) this.effects.push({ kind: "hold", yell: yell.id, level: signal.level });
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
