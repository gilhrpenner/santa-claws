// The tick is the next tick to process. Keep units in seconds and world units.
import {
  RAIL_HALF_WIDTH,
  SLOT_X,
  SLOT_TIER,
  TICKS_PER_SECOND as HZ,
  type Control,
  type Input,
  type SceneState,
} from "./contract";

export type Round = {
  seed: number;
  players?: 1 | 2 | 3 | 4;
  seconds?: 5 | 8 | 15 | 20;
  mode?: "solo" | "room" | "risk" | "practice" | "sweep";
};
type Direction = -1 | 0 | 1;
type Yell = { yell: number; charge: number; peak: number; control: Control };
type Player = Yell & {
  held: boolean;
  last: number;
  level: number;
  breath: number;
  push: Direction;
  force: number;
  pending: (Yell & { until: number; grabOnly: boolean })[];
  kicks: { force: number; until: number; control: Control }[];
};
export type SimState = {
  tick: number;
  grabbed: boolean;
  limit: number;
  seed: number;
  mode: NonNullable<Round["mode"]>;
  players: Player[];
  trolleyX: number;
  velocity: number;
  sabotage: number;
  bumper: Direction;
  swing: number;
  angularVelocity: number;
  elfAt: number;
  elfDir: -1 | 1;
  jackpotX: number;
};

// Mix the turn seed and event number with 32-bit integer operations.
function mix(n: number) {
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

function slide(seed: number, tick: number) {
  const phase = ((mix(seed) % 240) + tick) % 240;
  return (Math.abs(120 - phase) - 60) * 0.08;
}

export function initialState(round: Round): SimState {
  const mode = round.mode ?? ((round.players ?? 1) > 1 ? "room" : "solo");
  const seconds = round.seconds ?? (mode === "risk" ? 8 : mode === "room" ? 15 : 20);
  return {
    tick: 0,
    grabbed: false,
    limit: seconds * HZ,
    mode,
    seed: round.seed,
    trolleyX: 0,
    velocity: 0,
    sabotage: 0,
    bumper: 0,
    swing: 0,
    angularVelocity: 0,
    elfAt: 165 + (mix(round.seed) % 90),
    elfDir: mix(round.seed + 1) & 1 ? 1 : -1,
    jackpotX: slide(round.seed, 0),
    players: Array.from({ length: round.players ?? 1 }, () => ({
      yell: -1,
      held: false,
      last: 0,
      level: 0,
      peak: 0,
      charge: 0,
      control: "voice",
      breath: 1,
      push: 0,
      force: 0,
      pending: [],
      kicks: [],
    })),
  };
}

const clamp = (value: number, limit = 1) => Math.max(-limit, Math.min(value, limit));

function endYell(p: Player, tick: number) {
  if (!p.held) return;
  if (!p.push || p.control === "voice") {
    const { yell, charge, peak, control } = p;
    p.pending.push({ yell, charge, peak, control, grabOnly: !!p.push, until: tick + 90 });
  }
  p.held = false;
  p.level = p.charge = p.push = 0;
}

function apply(s: SimState, input: Input) {
  const p = s.players[input.player];
  if (!p) return;
  const { yell } = input;
  if (input.kind === "hold" && yell > p.yell) {
    endYell(p, s.tick);
    p.yell = yell;
    p.control = input.control;
    p.held = p.breath > 0;
    p.peak = 0;
  }
  const active = p.held && yell === p.yell;
  if (active) p.last = s.tick;
  if (input.kind === "hold" && active) {
    p.level = Math.max(0, Math.min(1, input.level));
    p.peak = Math.max(p.peak, p.level);
  } else if (input.kind === "end" && active) {
    endYell(p, s.tick);
  } else if (input.kind === "word") {
    const index = active ? -1 : p.pending.findIndex((old) => old.yell === yell);
    if (!active && index < 0) return;
    if (input.word === "grab") {
      if (input.player === 0) s.grabbed = true;
      return;
    }
    if (active ? p.push : p.pending[index].grabOnly) return;
    const source = active ? p : p.pending[index];
    // A voice direction consumes the charge. The pilot's follow-up grab
    // may still be in flight from the very same breath.
    if (!active) {
      if (source.control === "voice") p.pending[index] = { ...p.pending[index], grabOnly: true };
      else p.pending.splice(index, 1);
    }
    const dir = input.word === "right" ? 1 : -1;
    p.kicks.push({
      force: dir * source.charge * source.peak,
      until: s.tick + 12,
      control: source.control,
    });
    if (active) {
      p.push = dir;
      p.charge = 0;
    }
  }
}

function advance(s: SimState) {
  for (const p of s.players) {
    if (p.held && !p.push) {
      p.charge += p.level / 72;
      if (p.charge > 1 - 1e-10) p.charge = 1;
    }
    let keys = p.control === "keys" ? p.push * p.level : 0;
    let voice = p.control === "voice" ? p.push * p.level : 0;
    while (p.kicks.length && p.kicks[0].until <= s.tick) p.kicks.shift();
    for (const kick of p.kicks) {
      if (kick.control === "keys") keys += kick.force;
      else voice += kick.force;
    }
    p.force = clamp(voice + clamp(keys, s.mode === "room" ? 0.7 : 1));
    if (p.held) {
      p.breath -= (p.level * p.level) / 150;
      if (p.breath < 1e-10) {
        p.breath = 0;
        endYell(p, s.tick + 1);
      }
    } else {
      p.breath += 1 / 240;
      if (p.breath > 1 - 1e-10) p.breath = 1;
    }
  }
  // Scale contributions together so even opposed pushes share the same budget.
  let total = 0;
  for (let i = 1; i < s.players.length; i++) total += Math.abs(s.players[i].force);
  s.sabotage = 0;
  for (let i = 1; i < s.players.length; i++) {
    if (total > 0.8) s.players[i].force *= 0.8 / total;
    s.sabotage += s.players[i].force;
  }
  let force = s.players[0].force + s.sabotage;
  if (s.mode === "solo" && s.tick >= s.elfAt) {
    force += s.elfDir * 0.27;
    if (s.tick === s.elfAt + 11) {
      const pattern = mix(s.seed + s.elfAt);
      s.elfAt += 225 + (pattern % 105);
      s.elfDir = pattern & 1 ? 1 : -1;
    }
  }
  if (s.mode === "risk") s.jackpotX = slide(s.seed, s.tick + 1);

  const previous = s.velocity;
  if (s.mode === "sweep") {
    // The rail drives itself. Loudness excites the pendulum, only grab steers a drop.
    s.velocity = s.tick % 240 < 60 || s.tick % 240 >= 180 ? 4.5 : -4.5;
  } else {
    // The bumper disengages the motor until this shove lets up.
    if (force * s.bumper <= 0) s.bumper = 0;
    s.velocity = clamp(previous * 0.955 + (s.bumper ? 0 : force * 2.8), MAX_SPEED);
  }
  s.trolleyX += s.velocity / HZ;
  if (Math.abs(s.trolleyX) > RAIL_HALF_WIDTH) {
    s.bumper = s.trolleyX > 0 ? 1 : -1;
    s.trolleyX = s.bumper * RAIL_HALF_WIDTH;
    // Spring-loaded buffer: with 4.5% drag this returns about three units.
    s.velocity = -s.bumper * 8.5;
  }
  const drive = s.mode === "sweep" ? s.players[0].level * (s.velocity > 0 ? 6 : -6) : 0;
  s.angularVelocity +=
    (drive - 18 * s.swing - 3 * s.angularVelocity) / HZ - (s.velocity - previous) * 0.14;
  s.swing += s.angularVelocity / HZ;
}

const MAX_SPEED = 26;
const ROPE = 2.6;
const BEST_GRIP = [0, 0.9, 0.75, 0.55, 0.6];

/** A risk landing has no numbered slot. A zero grip always means out of reach. */
export function evaluateLanding(s: SimState) {
  const landingX = s.trolleyX + s.swing * ROPE;
  const speed = Math.min(MAX_SPEED, Math.abs(s.velocity + s.angularVelocity * ROPE));
  const nearest = Math.max(0, Math.min(SLOT_X.length - 1, Math.round((landingX - SLOT_X[0]) / 1.5)));
  const risk = s.mode === "risk";
  const offset = Math.abs(landingX - (risk ? s.jackpotX : SLOT_X[nearest]));
  const best = BEST_GRIP[risk ? 4 : SLOT_TIER[nearest]];
  const grip =
    offset > 0.75 ? 0 : Math.max(0.05, best * (1 - (0.6 * offset) / 0.75 - (0.4 * speed) / MAX_SPEED));
  return { landingX, speed, offset, nearest, slot: risk || !grip ? null : nearest, grip };
}

export function rollCatch(s: SimState, roll: number) {
  return roll < evaluateLanding(s).grip;
}

export function sceneFields(
  s: SimState,
): Pick<SceneState, "trolleyX" | "swing" | "landingX" | "grip" | "players" | "elf" | "jackpotX"> {
  const { landingX, grip } = evaluateLanding(s);
  return {
    trolleyX: s.trolleyX,
    swing: s.swing,
    landingX,
    grip,
    jackpotX: s.jackpotX,
    players: s.players.map(({ level, charge, breath, push }) => ({ level, charge, breath, push })),
    elf: {
      visible: s.mode === "solo",
      dir: s.elfDir,
      windup: s.mode === "solo" ? Math.max(0, clamp(1 - (s.elfAt - s.tick) / 60)) : 0,
    },
  };
}

/** Inputs must already be ordered. Each replay scans them once, including on rewind. */
export function runToTick(from: SimState, to: number, log: readonly Input[] = []): SimState {
  const s = {
    ...from,
    players: from.players.map((p) => ({ ...p, pending: p.pending.slice(), kicks: p.kicks.slice() })),
  };
  let i = 0;
  while (i < log.length && log[i].tick < s.tick) i++;
  while (s.tick < to && !s.grabbed) {
    for (const p of s.players) {
      while (p.pending.length && p.pending[0].until <= s.tick) p.pending.shift();
      if (p.held && s.tick - p.last >= 72) endYell(p, s.tick);
    }
    while (i < log.length && log[i].tick === s.tick) apply(s, log[i++]);
    if (!s.grabbed) advance(s);
    if (++s.tick === s.limit) s.grabbed = true;
  }
  return s;
}

export function step(s: SimState, inputs: readonly Input[] = []) {
  return runToTick(s, s.tick + 1, inputs);
}

export function orderInputs(a: Input, b: Input) {
  return a.tick - b.tick || a.player - b.player || a.seq - b.seq;
}

/** Server entry point for an unordered log. Never sort the caller's input in place. */
export function replay(round: Round, log: readonly Input[]) {
  const s = initialState(round);
  return runToTick(s, s.limit, [...log].sort(orderInputs));
}
