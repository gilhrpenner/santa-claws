import type { Phase, SceneState } from "../../shared/contract";
import type { Cue, Loop } from "./effects";

export type Frame = {
  state: SceneState;
  turn?: string;
  seconds?: number;
  summary?: boolean;
  miss?: boolean;
};

export type Motion = Partial<Record<Loop, number>>;

const order: Record<Phase, number> = {
  aiming: 0,
  risking: 0,
  plunging: 1,
  grabbing: 2,
  lifting: 3,
  carrying: 4,
  dropping: 5,
  slipped: 6,
  snatched: 6,
  unwrapping: 6,
  coal: 7,
  deciding: 8,
  attract: 9,
};

// Crossings in the displayed animation, never timeouts based on a guessed
// flight time. A stalled plunge can stay at 100% until the server replies.
const accents: Partial<Record<Phase, [number, Cue][]>> = {
  plunging: [[0, "plunge"]],
  grabbing: [[0.22, "grab"]],
  lifting: [[0, "lift"]],
  carrying: [[0, "carry"]],
  dropping: [
    [0.1, "drop"],
    [0.46, "clatter"],
  ],
  snatched: [[0, "snatched"]],
  coal: [[0, "coal"]],
};

export class SoundEvents {
  private previous?: Frame;
  private time = 0;
  private turn?: string;
  private seen = new Set<string>();
  private ticks = new Set<number>();

  read(frame: Frame, time: number) {
    const { state, turn, seconds, summary } = frame;
    const { phase, progress, elf, players, prize } = state;
    const cues: Cue[] = [];
    const motion: Motion = {};
    const result = { cues, motion };
    const before = this.previous;
    if (turn && turn !== this.turn) {
      if (this.seen.has(turn)) return result;
      this.seen.add(turn);
      this.turn = turn;
      this.ticks.clear();
      this.previous = undefined;
    }
    const old = this.previous?.state;
    // Keep the high-water mark through clock corrections and log replays.
    if (
      old &&
      (order[phase] < order[old.phase] ||
        (order[phase] === order[old.phase] && (phase !== old.phase || progress < old.progress)))
    )
      return result;

    const dt = (time - this.time) / 1000;
    this.previous = frame;
    this.time = time;
    // The first frame is a baseline, including a reload onto an open prize.
    if (!old) {
      if (seconds) this.ticks.add(seconds);
      return result;
    }
    const from = old.phase === phase ? old.progress : -1;
    const crossed = (at: number) => from < at && progress >= at;
    for (const [at, cue] of accents[phase] ?? []) {
      if (crossed(at)) cues.push(cue);
    }
    if (phase === "slipped" && crossed(0)) {
      cues.push((frame.miss ?? state.targetSlot === null) ? "miss" : "slip");
    }
    if (phase === "unwrapping" && crossed(0.34)) {
      const price = prize?.cents ?? 0;
      cues.push(price >= 50000 ? "jackpot" : price >= 5000 ? "gold" : "unwrap");
    }
    if (summary && !before?.summary) cues.push("winner");

    const steering = phase === "aiming" || phase === "risking";
    if ((steering || phase === "carrying") && dt > 0 && old.phase === phase) {
      const distance = Math.hypot(state.trolleyX - old.trolleyX, state.trolleyZ - old.trolleyZ);
      motion.motor = Math.min(1, Math.sqrt(distance / dt / 16));
    }
    if (!steering) return result;
    motion.creak = Math.min(1, Math.hypot(state.swingX, state.swingZ) * 2.2);
    motion.charge = Math.max(0, ...players.map((p) => p.charge));
    motion.windup = elf.visible && elf.windup < 1 ? elf.windup : 0;
    if (phase === "risking") motion.risk = 0.2 + 0.8 * progress;

    if (
      seconds &&
      Math.abs(seconds) <= 5 &&
      !this.ticks.has(seconds) &&
      (!before?.seconds ||
        seconds * before.seconds < 0 ||
        Math.abs(seconds) < Math.abs(before.seconds))
    ) {
      this.ticks.add(seconds);
      cues.push("tick");
    }
    if (progress <= from) return result;
    if (
      elf.visible &&
      old.elf.windup < 1 &&
      (elf.windup === 1 || (elf.windup === 0 && old.elf.windup > 0))
    )
      cues.push("shove");
    // Keys send word and end together. The push flag can be gone by the
    // very next painted frame, but the charge has still been released.
    if (
      players.some((p, i) => {
        const prev = old.players[i];
        return prev && ((p.push && p.push !== prev.push) || prev.charge > p.charge);
      })
    )
      cues.push("push");
    return result;
  }
}
