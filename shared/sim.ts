// The tick is the next tick to process. Keep units in seconds and world units.
import {
  RAIL_HALF_WIDTH,
  RAIL_HALF_DEPTH,
  SLOTS,
  type Direction,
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
const directions: Record<Direction, [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  forward: [0, -1],
  back: [0, 1],
};
const directionNames = Object.keys(directions) as Direction[];
const length = (x: number, z: number) => Math.sqrt(x * x + z * z);
function scale(x: number, z: number, limit: number) {
  const magnitude = length(x, z);
  return magnitude > limit ? limit / magnitude : 1;
}

type Yell = { yell: number; charge: number; peak: number; control: Control };
type Player = Yell & {
  held: boolean;
  last: number;
  level: number;
  breath: number;
  push: Direction | null;
  forceX: number;
  forceZ: number;
  pending: (Yell & { until: number; grabOnly: boolean })[];
  kicks: { x: number; z: number; until: number; control: Control }[];
};
export type SimState = {
  tick: number;
  grabbed: boolean;
  limit: number;
  seed: number;
  mode: NonNullable<Round["mode"]>;
  players: Player[];
  trolleyX: number;
  trolleyZ: number;
  velocityX: number;
  velocityZ: number;
  sabotageX: number;
  sabotageZ: number;
  bumperX: number;
  bumperZ: number;
  swingX: number;
  swingZ: number;
  angularVelocityX: number;
  angularVelocityZ: number;
  elfAt: number;
  elfDir: Direction;
  jackpotX: number;
  jackpotZ: number;
};

// Mix the turn seed and event number with 32-bit integer operations.
function mix(n: number) {
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

function slide(seed: number, tick: number) {
  const phase = (mix(seed) + tick) % 200;
  return (Math.abs(100 - phase) - 50) * 0.08;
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
    trolleyZ: 0,
    velocityX: 0,
    velocityZ: 0,
    sabotageX: 0,
    sabotageZ: 0,
    bumperX: 0,
    bumperZ: 0,
    swingX: 0,
    swingZ: 0,
    angularVelocityX: 0,
    angularVelocityZ: 0,
    elfAt: 165 + (mix(round.seed) % 90),
    elfDir: directionNames[mix(round.seed + 1) % 4],
    jackpotX: slide(round.seed, 0),
    jackpotZ: 0,
    players: Array.from({ length: round.players ?? 1 }, () => ({
      yell: -1,
      held: false,
      last: 0,
      level: 0,
      peak: 0,
      charge: 0,
      control: "voice",
      breath: 1,
      push: null,
      forceX: 0,
      forceZ: 0,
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
  p.level = p.charge = 0;
  p.push = null;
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
    const [x, z] = directions[input.word];
    const kick = source.charge * source.peak;
    p.kicks.push({
      x: x * kick,
      z: z * kick,
      until: s.tick + 12,
      control: source.control,
    });
    if (active) {
      p.push = input.word;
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
    const push = p.push && directions[p.push];
    let keysX = 0,
      keysZ = 0,
      voiceX = 0,
      voiceZ = 0;
    if (push) {
      if (p.control === "keys") {
        keysX = push[0] * p.level;
        keysZ = push[1] * p.level;
      } else {
        voiceX = push[0] * p.level;
        voiceZ = push[1] * p.level;
      }
    }
    while (p.kicks.length && p.kicks[0].until <= s.tick) p.kicks.shift();
    for (const kick of p.kicks) {
      if (kick.control === "keys") {
        keysX += kick.x;
        keysZ += kick.z;
      } else {
        voiceX += kick.x;
        voiceZ += kick.z;
      }
    }
    const keyScale = scale(keysX, keysZ, s.mode === "room" ? 0.7 : 1);
    const x = voiceX + keysX * keyScale;
    const z = voiceZ + keysZ * keyScale;
    const playerScale = scale(x, z, 1);
    p.forceX = x * playerScale;
    p.forceZ = z * playerScale;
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
  for (let i = 1; i < s.players.length; i++) {
    const p = s.players[i];
    total += length(p.forceX, p.forceZ);
  }
  s.sabotageX = s.sabotageZ = 0;
  for (let i = 1; i < s.players.length; i++) {
    const p = s.players[i];
    if (total > 0.8) {
      p.forceX *= 0.8 / total;
      p.forceZ *= 0.8 / total;
    }
    s.sabotageX += p.forceX;
    s.sabotageZ += p.forceZ;
  }
  let forceX = s.players[0].forceX + s.sabotageX;
  let forceZ = s.players[0].forceZ + s.sabotageZ;
  if (s.mode === "solo" && s.tick >= s.elfAt) {
    const [x, z] = directions[s.elfDir];
    forceX += x * 0.27;
    forceZ += z * 0.27;
    if (s.tick === s.elfAt + 11) {
      const pattern = mix(s.seed + s.elfAt);
      s.elfAt += 225 + (pattern % 105);
      s.elfDir = directionNames[pattern % 4];
    }
  }
  if (s.mode === "risk") s.jackpotX = slide(s.seed, s.tick + 1);

  const previousX = s.velocityX;
  const previousZ = s.velocityZ;
  const sweep = s.mode === "sweep";
  if (sweep) {
    // Cross each of the five drill targets in one 5-second pass.
    const t = s.tick % 144;
    const sign = t < 36 || t >= 108 ? 1 : -1;
    s.velocityX = s.tick < 144 ? sign * 5.5 : 0;
    s.velocityZ = s.tick >= 144 && s.tick < 288 ? sign * 4 : 0;
  } else {
    // Each bumper cuts just the motor pushing into it until that shove ends.
    if (forceX * s.bumperX <= 0) s.bumperX = 0;
    if (forceZ * s.bumperZ <= 0) s.bumperZ = 0;
    const vx = previousX * DRAG + (s.bumperX ? 0 : forceX * 2.52);
    const vz = previousZ * DRAG + (s.bumperZ ? 0 : forceZ * 2.52);
    const cap = scale(vx, vz, MAX_SPEED);
    s.velocityX = vx * cap;
    s.velocityZ = vz * cap;
  }
  s.trolleyX += s.velocityX / HZ;
  s.trolleyZ += s.velocityZ / HZ;
  if (Math.abs(s.trolleyX) > RAIL_HALF_WIDTH) {
    s.bumperX = Math.sign(s.trolleyX);
    s.trolleyX = s.bumperX * RAIL_HALF_WIDTH;
    s.velocityX = -s.bumperX * REBOUND;
  }
  if (Math.abs(s.trolleyZ) > RAIL_HALF_DEPTH) {
    s.bumperZ = Math.sign(s.trolleyZ);
    s.trolleyZ = s.bumperZ * RAIL_HALF_DEPTH;
    s.velocityZ = -s.bumperZ * REBOUND;
  }
  const drive = sweep ? s.players[0].level * 6 : 0;
  s.angularVelocityX +=
    (drive * Math.sign(s.velocityX) - 18 * s.swingX - 3 * s.angularVelocityX) / HZ -
    (s.velocityX - previousX) * 0.14;
  s.angularVelocityZ +=
    (drive * Math.sign(s.velocityZ) - 18 * s.swingZ - 3 * s.angularVelocityZ) / HZ -
    (s.velocityZ - previousZ) * 0.14;
  s.swingX += s.angularVelocityX / HZ;
  s.swingZ += s.angularVelocityZ / HZ;
}

const DRAG = 0.94;
const REBOUND = 10.5; // Coasts 2.74 units back into the cabinet at 6% drag.
const MAX_SPEED = 26;
const ROPE = 2.6;
const BEST_GRIP = [0, 0.9, 0.75, 0.55, 0.6];

/** A risk landing has no numbered slot. A zero grip always means out of reach. */
export function evaluateLanding(s: SimState) {
  const landingX = s.trolleyX + s.swingX * ROPE;
  const landingZ = s.trolleyZ + s.swingZ * ROPE;
  const speed = Math.min(
    MAX_SPEED,
    length(s.velocityX + s.angularVelocityX * ROPE, s.velocityZ + s.angularVelocityZ * ROPE),
  );
  // Keep the nearest band for room scoring even on a miss. There are no
  // slots under the chute, and the grab radius is smaller than half a cell.
  let nearest = 0;
  let distance = Infinity;
  for (let i = 0; i < SLOTS.length; i++) {
    const dx = landingX - SLOTS[i].x;
    const dz = landingZ - SLOTS[i].z;
    const d = dx * dx + dz * dz;
    if (d < distance) {
      nearest = i;
      distance = d;
    }
  }
  const risk = s.mode === "risk";
  const offset = risk ? length(landingX - s.jackpotX, landingZ - s.jackpotZ) : Math.sqrt(distance);
  const best = BEST_GRIP[risk ? 4 : SLOTS[nearest].tier];
  const outside = Math.abs(landingX) > RAIL_HALF_WIDTH || Math.abs(landingZ) > RAIL_HALF_DEPTH;
  const grip =
    outside || offset > 0.75
      ? 0
      : Math.max(0.05, best * (1 - (0.6 * offset) / 0.75 - (0.4 * speed) / MAX_SPEED));
  return { landingX, landingZ, speed, offset, nearest, slot: risk || !grip ? null : nearest, grip };
}

export function rollCatch(s: SimState, roll: number) {
  return roll < evaluateLanding(s).grip;
}

export function sceneFields(
  s: SimState,
): Pick<
  SceneState,
  | "trolleyX"
  | "trolleyZ"
  | "swingX"
  | "swingZ"
  | "landingX"
  | "landingZ"
  | "grip"
  | "players"
  | "elf"
  | "jackpotX"
  | "jackpotZ"
> {
  const { landingX, landingZ, grip } = evaluateLanding(s);
  return {
    trolleyX: s.trolleyX,
    trolleyZ: s.trolleyZ,
    swingX: s.swingX,
    swingZ: s.swingZ,
    landingX,
    landingZ,
    grip,
    jackpotX: s.jackpotX,
    jackpotZ: s.jackpotZ,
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
    players: from.players.map((p) => ({
      ...p,
      pending: p.pending.slice(),
      kicks: p.kicks.slice(),
    })),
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
