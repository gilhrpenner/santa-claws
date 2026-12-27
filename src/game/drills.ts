import {
  SLOTS,
  type Control,
  type SceneState,
  type VoiceMeter,
  type Word,
  type YellEvent,
} from "../../shared/contract";
import { evaluateLanding } from "../../shared/sim";
import { spoken } from "../voice/words";
import { RoundClock } from "./clock";

export const drills = {
  words: { name: "Words", count: 50 },
  levels: { name: "Levels", count: 15 },
  combo: { name: "Left + grab", count: 10 },
  targets: { name: "Targets", count: 10 },
  sweep: { name: "Sweep", count: 10 },
};
export type Drill = keyof typeof drills;
export type Score = {
  drill: Drill;
  control: Control;
  correct: boolean;
  localMs?: number;
  wordMs?: number;
  falseGrab?: boolean;
  level?: VoiceMeter["label"];
};

const levels = ["quiet", "whisper", "talk", "scream"] as const;
const commands = ["left", "right", "forward", "back", "grab"] as const;
const targetOrder = [6, 2, 7, 8, 10, 2, 8, 10, 7, 6];
export const drillTargets = new Set(targetOrder);

/** One numbered prompt. Only timing, command correctness and meter buckets
 * leave this object. No microphone data or transcripts are ever stored. */
export class Trial {
  readonly drill: Drill;
  readonly index: number;
  readonly control: Control;
  readonly clock: RoundClock;
  readonly prompt: string;
  readonly target: number;
  readonly expected: Word;
  readonly level: VoiceMeter["label"];
  readonly started: number;
  readonly aiming: boolean;
  firstSignal?: number;
  firstFrame?: number;
  peak = 0;
  private held?: number;
  private ended?: number;
  private firstWord?: number;
  private words: Word[] = [];
  private doneAt?: number;
  score?: Score;

  constructor(drill: Drill, index: number, control: Control, now: number) {
    this.drill = drill;
    this.index = index;
    this.control = control;
    this.started = now;
    this.aiming = drill === "targets" || drill === "sweep";
    this.clock = new RoundClock(
      { seed: index, seconds: 5, mode: drill === "sweep" ? "sweep" : "practice" },
      now,
    );
    this.target = targetOrder[index % 10];
    this.expected = commands[index % commands.length];
    this.level = drill === "levels" ? levels[1 + (index % 3)] : index % 2 ? "scream" : "talk";
    const { x, z } = SLOTS[this.target];
    const side = x < 0 ? "left" : x > 0 ? "right" : z < 0 ? spoken.forward : z > 0 ? spoken.back : "centre";
    this.prompt = this.aiming
      ? "Land on " + side
      : drill === "combo"
        ? "Hold LEFT, then GRAB"
        : drill === "levels"
          ? this.level + " · " + spoken[this.expected].toUpperCase()
          : (control === "voice" ? this.level + " · " : "") + spoken[this.expected].toUpperCase();
  }

  meter(meter: VoiceMeter, now: number) {
    if (this.score || meter.label === "quiet") return;
    this.firstSignal ??= now;
    this.peak = Math.max(this.peak, levels.indexOf(meter.label));
  }

  input(event: YellEvent, now: number) {
    this.clock.advance(now);
    if (this.score || this.clock.state.grabbed) return;
    if (event.kind === "hold") {
      this.firstSignal ??= now;
      this.held ??= now;
    } else if (event.kind === "word") {
      this.words.push(event.word);
      this.firstWord ??= now;
    } else this.ended ??= now;
    this.clock.input(event, this.control, now);
  }

  frame(now: number) {
    if (this.firstSignal !== undefined) this.firstFrame ??= now;
    if (this.doneAt !== undefined) return now - this.doneAt >= 800;
    this.clock.advance(now);
    const { state } = this.clock;
    const finished = this.ended !== undefined && now - this.ended > 350;
    const ready =
      this.drill === "levels"
        ? finished
        : this.drill === "words"
          ? finished && this.words.length > 0
          : false;
    if (!ready && !state.grabbed) return false;
    const grab = this.words.indexOf("grab");
    const ok = this.aiming
      ? grab >= 0 && state.grabbed && evaluateLanding(state).slot === this.target
      : this.drill === "combo"
        ? this.words[0] === "left" &&
          state.grabbed &&
          grab > 0 &&
          this.held !== undefined &&
          (this.ended ?? now) - this.held >= 500
        : this.drill === "levels"
          ? levels[this.peak] === this.level
          : this.words[0] === this.expected;
    this.score = {
      drill: this.drill,
      control: this.control,
      correct: ok,
      level: this.level,
      localMs:
        this.firstSignal !== undefined && this.firstFrame !== undefined
          ? this.firstFrame - this.firstSignal
          : undefined,
      wordMs:
        this.firstWord !== undefined && this.held !== undefined
          ? this.firstWord - this.held
          : undefined,
      falseGrab: this.drill === "words" && this.expected !== "grab" ? grab >= 0 : undefined,
    };
    this.doneAt = now;
    return false;
  }

  getState = (): SceneState => {
    const done = this.doneAt !== undefined;
    return {
      ...this.clock.display(),
      phase: done ? "plunging" : "aiming",
      progress: done
        ? Math.min(1, (performance.now() - this.doneAt!) / 420)
        : this.clock.state.tick / 300,
      holding: false,
      slots: SLOTS.map(({ tier }) => ({ tier, filled: true })),
      prize: null,
      targetSlot: done ? evaluateLanding(this.clock.state).slot : null,
    };
  };
}

function fraction(scores: Score[]) {
  return scores.length ? scores.filter((s) => s.correct).length / scores.length : undefined;
}
const percent = (n: number) => Math.round(n * 100) + "%";
function accuracy(scores: Score[]) {
  const hit = fraction(scores);
  return hit === undefined
    ? "—"
    : percent(hit) + " (" + scores.filter((s) => s.correct).length + "/" + scores.length + ")";
}
function timing(scores: Score[], key: "localMs" | "wordMs") {
  const ms = scores.flatMap((s) => (s[key] === undefined ? [] : [s[key]])).sort((a, b) => a - b);
  if (!ms.length) return "—";
  const index = key === "localMs" ? ms.length - 1 : Math.ceil(ms.length * 0.9) - 1;
  return Math.round(ms[index]) + " ms";
}

/** Keep the keyboard rehearsal and actual microphone trials separate. */
export function scoreRows(scores: Score[]) {
  const keyboard = scores.filter((s) => s.control === "keys" && s.drill === "targets");
  const baseline = fraction(keyboard);
  function column(control: Control) {
    const all = scores.filter((s) => s.control === control);
    const pick = (drill: Drill) => all.filter((s) => s.drill === drill);
    const words = pick("words");
    const directions = words.filter((s) => s.falseGrab !== undefined);
    const relative = (drill: Drill) => {
      const tries = pick(drill);
      const value = fraction(tries);
      return keyboard.length === 10 && baseline && tries.length === 10 && value !== undefined
        ? percent(value / baseline)
        : "—";
    };
    return [
      timing(all, "localMs"),
      accuracy(words),
      ...(["talk", "scream"] as const).map((label) =>
        control === "voice" ? accuracy(words.filter((s) => s.level === label)) : "—",
      ),
      accuracy(pick("combo")),
      directions.length
        ? directions.filter((s) => s.falseGrab).length + "/" + directions.length
        : "—",
      timing(words, "wordMs"),
      accuracy(pick("levels")),
      accuracy(pick("targets")),
      accuracy(pick("sweep")),
      control === "voice" ? relative("targets") : "—",
      relative("sweep"),
    ];
  }
  const voice = column("voice"),
    keys = column("keys");
  return [
    ["Input → frame (max)", "<100 ms"],
    ["All words", "90%"],
    ["Talk", "90%"],
    ["Scream", "90%"],
    ["Held + grab", "8/10"],
    ["False grabs", "0/40"],
    ["Word p90", "<700 ms"],
    ["Levels", "90%"],
    ["Targets", "Keys ≥5/10"],
    ["Sweep", "10 tries"],
    ["Voice / keys", "70%"],
    ["Sweep / keys", "50%"],
  ].map(([label, goal], i) => [label, voice[i], keys[i], goal]);
}
