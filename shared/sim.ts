// The tick is the next tick to process. Keep units in seconds and world units.
import {
  RAIL_HALF_WIDTH,
  RAIL_HALF_DEPTH,
  type Direction,
  TICKS_PER_SECOND as HZ,
  type Control,
  type Input,
  type Knock,
  type SceneState,
} from "./contract";

import { grasp } from "./grab";
import { CENTRE } from "./heap";
import { fullPile, pileFor } from "./pile";
import { GLASS, ROPE, swingStep, type Bob } from "./swing";

export type Round = {
  seed: number;
  players?: 1 | 2 | 3 | 4;
  seconds?: 5 | 8 | 15 | 20;
  mode?: "solo" | "room" | "risk" | "practice" | "sweep";
  /** Which filling of the machine is being played. */
  pile?: number;
  /** In a jackpot round, the slot of the ball that was caught. */
  jackpotSlot?: number;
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

type Yell = { pulses: number; yell: number; charge: number; peak: number; control: Control };
type Player = Yell & {
  held: boolean;
  peakUsed: boolean;
  last: number;
  level: number;
  push: Direction | null;
  forceX: number;
  forceZ: number;
  pending: (Yell & { until: number })[];
  kicks: { yell: number; x: number; z: number; peak: number; until: number; control: Control }[];
};
export type SimState = {
  tick: number;
  grabbed: boolean;
  limit: number;
  seed: number;
  pile?: number;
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
  knock: Knock;
  elfAt: number;
  elfDir: Direction;
  jackpotSlot?: number;
  jackpotX: number;
  jackpotZ: number;
};

// Mix the turn seed and event number with 32-bit integer operations.
function mix(n: number) {
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

function knock(s: SimState, on: Knock["on"], speed: number, x: number, z: number) {
  // Leaning on a side is not a bounce.
  if (speed > 1.2) s.knock = { count: s.knock.count + 1, speed, x, z, on };
}

function slide(seed: number, tick: number) {
  const phase = (mix(seed) + tick) % 200;
  return (Math.abs(100 - phase) - 50) * 0.08;
}

/** The presents around the centre one. A solo turn starts between it and one of these. */
const neighbours = [2, 6, 8, 10] as const;
/** How far from the middle of that gap he may start on each axis, in 1024ths. */
const SPREAD = 370;

/** It never looks at whether a grab from there would work, so a few of them do. Turns without
 * a filling keep the original start above the middle. */
function startOf({ seed, pile }: Round, mode: SimState["mode"]) {
  if (mode !== "solo" || pile === undefined) return { x: 0, z: 0 };
  const { seats } = pileFor(pile);
  const a = seats[7]!;
  const b = seats[neighbours[mix(seed + 2) % 4]!]!;
  const off = (n: number) => ((mix(seed + n) % (2 * SPREAD + 1)) - SPREAD) / 1024;
  return { x: (a.x + b.x) / 2 + off(3), z: (a.z + b.z) / 2 + off(4) };
}

export function initialState(round: Round): SimState {
  const mode = round.mode ?? ((round.players ?? 1) > 1 ? "room" : "solo");
  const start = startOf(round, mode);
  const seconds = round.seconds ?? (mode === "risk" ? 8 : mode === "room" ? 15 : 20);
  return {
    tick: 0,
    grabbed: false,
    limit: seconds * HZ,
    mode,
    seed: round.seed,
    pile: round.pile,
    trolleyX: start.x,
    trolleyZ: start.z,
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
    knock: { count: 0, speed: 0, x: 0, z: 0, on: "glass" },
    elfAt: 165 + (mix(round.seed) % 90),
    elfDir: directionNames[mix(round.seed + 1) % 4],
    jackpotSlot: round.jackpotSlot,
    jackpotX: slide(round.seed, 0),
    jackpotZ: 0,
    players: Array.from({ length: round.players ?? 1 }, () => ({
      yell: -1,
      held: false,
      peakUsed: false,
      last: 0,
      level: 0,
      pulses: 0,
      peak: 0,
      charge: 0,
      control: "voice",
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
    const { yell, charge, peak, control, pulses } = p;
    p.pending.push({ yell, charge, peak, control, pulses, until: tick + 90 });
  }
  p.held = false;
  p.level = p.charge = 0;
  p.push = null;
}

// A spoken word at the calibrated talking level (0.6) travels about a fifth
// of either half-rail. Above that level, lean harder into the shout.
function voiceImpulse(peak: number, z: number) {
  const force = 0.025 + 0.22 * peak ** 2 + 0.5 * Math.max(0, peak - 0.6) ** 2;
  return force * (z ? RAIL_HALF_DEPTH / RAIL_HALF_WIDTH : 1);
}

const KICK_TICKS = 12;

function apply(s: SimState, input: Input) {
  const p = s.players[input.player];
  if (!p) return;
  const { yell } = input;
  if (input.kind === "hold" && yell > p.yell) {
    endYell(p, s.tick);
    p.yell = yell;
    p.control = input.control;
    p.held = true;
    p.pulses = 0;
    p.peak = 0;
  }
  const active = p.held && yell === p.yell;
  if (active) p.last = s.tick;
  if (input.kind === "hold" && active) {
    p.level = Math.max(0, Math.min(1, input.level));
    // Words delivered together share the available peak. As soon as another
    // sample arrives, a quieter repeat can steer gently after a shout.
    p.peak = p.peakUsed ? p.level : Math.max(p.peak, p.level);
    p.peakUsed = false;
    if (p.control === "voice" && p.push) {
      // A partial can identify the word before the loudest part of the vowel.
      let i = p.kicks.length - 1;
      while (i >= 0 && p.kicks[i].yell !== yell) i--;
      if (i >= 0 && p.kicks[i].until > s.tick && p.level > p.kicks[i].peak) {
        const kick = p.kicks[i];
        const [dx, dz] = directions[p.push];
        // Add just the newly measured impulse over the remaining ticks.
        const extra = voiceImpulse(p.level, dz) - voiceImpulse(kick.peak, dz);
        const force = Math.min(1, length(kick.x, kick.z) + extra * KICK_TICKS / (kick.until - s.tick));
        p.kicks[i] = { ...kick, peak: p.level, x: dx * force, z: dz * force };
      }
    }
  } else if (input.kind === "end" && active) {
    endYell(p, s.tick);
  } else if (input.kind === "word") {
    const index = active ? -1 : p.pending.findIndex((old) => old.yell === yell);
    if (!active && index < 0) return;
    if (input.word === "grab") {
      if (input.player === 0) s.grabbed = true;
      return;
    }
    const source = active ? p : p.pending[index];
    const pulse = input.pulse ?? 0;
    if (pulse !== source.pulses || (pulse && source.control !== "voice")) return;
    if (active) p.pulses++;
    else if (source.control === "voice") p.pending[index] = { ...p.pending[index], pulses: pulse + 1 };
    else p.pending.splice(index, 1);
    const [x, z] = directions[input.word];
    const kick = source.control === "voice" ? voiceImpulse(source.peak, z) : source.charge * source.peak;
    // A bumper cuts the shove that hit it. A new word can push again
    // even when recognition delivers overlapping shoves.
    if (source.control === "voice") {
      if (x) s.bumperX = 0;
      if (z) s.bumperZ = 0;
    }
    p.kicks.push({
      yell,
      peak: source.peak,
      x: x * kick,
      z: z * kick,
      until: s.tick + KICK_TICKS,
      control: source.control,
    });
    if (active) {
      p.peakUsed = source.control === "voice";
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
    if (push && p.control === "keys") {
      keysX = push[0] * p.level;
      keysZ = push[1] * p.level;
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
    // One strong call can counter the elf, including on the shorter depth rail.
    const shove = voiceImpulse(0.8, z);
    forceX += x * shove;
    forceZ += z * shove;
    if (s.tick === s.elfAt + KICK_TICKS - 1) {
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
    knock(s, "rail", s.velocityX * s.bumperX, s.bumperX, 0);
    s.velocityX = -s.bumperX * rebound(s, s.velocityX);
  }
  if (Math.abs(s.trolleyZ) > RAIL_HALF_DEPTH) {
    s.bumperZ = Math.sign(s.trolleyZ);
    s.trolleyZ = s.bumperZ * RAIL_HALF_DEPTH;
    knock(s, "rail", s.velocityZ * s.bumperZ, 0, s.bumperZ);
    s.velocityZ = -s.bumperZ * rebound(s, s.velocityZ);
  }
  if (sweep) {
    // The drill carries him past on a stiff cable. Only the player's volume sets him swinging.
    const drive = s.players[0].level * 6;
    s.angularVelocityX +=
      (drive * Math.sign(s.velocityX) - 18 * s.swingX - 3 * s.angularVelocityX) / HZ -
      (s.velocityX - previousX) * 0.14;
    s.angularVelocityZ +=
      (drive * Math.sign(s.velocityZ) - 18 * s.swingZ - 3 * s.angularVelocityZ) / HZ -
      (s.velocityZ - previousZ) * 0.14;
    s.swingX += s.angularVelocityX / HZ;
    s.swingZ += s.angularVelocityZ / HZ;
    return;
  }
  const bob: Bob = { swing: s.swingX, turn: s.angularVelocityX };
  const hitX = swingStep(bob, s.trolleyX, s.velocityX, previousX, GLASS.x, 1 / HZ);
  const x = Math.sign(s.trolleyX + bob.swing * ROPE);
  s.swingX = bob.swing;
  s.angularVelocityX = bob.turn;
  bob.swing = s.swingZ;
  bob.turn = s.angularVelocityZ;
  const hitZ = swingStep(bob, s.trolleyZ, s.velocityZ, previousZ, GLASS.z, 1 / HZ);
  const z = Math.sign(s.trolleyZ + bob.swing * ROPE);
  s.swingZ = bob.swing;
  s.angularVelocityZ = bob.turn;
  if (hitX > hitZ) knock(s, "glass", hitX, x, 0);
  else knock(s, "glass", hitZ, 0, z);
}

const DRAG = 0.94;
// Let the carriage settle near the requested side. A glancing tap must
// never throw him back across the entire front row.
function rebound(s: SimState, speed: number) {
  return s.players[0].control === "voice" ? Math.min(6.4, Math.abs(speed) * 0.48) : 10.5;
}
const MAX_SPEED = 26;
/** Test the intended shell against its neighbours even if it was just taken.
 * Solo settlement needs its index to check the generation and refund a lost race. */
export function evaluateAttempt(s: SimState, filled: readonly boolean[]) {
  const vx = s.velocityX + s.angularVelocityX * ROPE;
  const vz = s.velocityZ + s.angularVelocityZ * ROPE;
  // Two ticks of linear braking carry the sling one tick at its current velocity.
  const landingX = s.trolleyX + s.swingX * ROPE + vx / HZ;
  const landingZ = s.trolleyZ + s.swingZ * ROPE + vz / HZ;
  const speed = Math.min(MAX_SPEED, length(vx, vz));
  const pile = pileFor(s.pile);
  let nearest = 0;
  let distance = Infinity;
  for (const [i, seat] of pile.seats.entries()) {
    const dx = landingX - seat.x;
    const dz = landingZ - seat.z;
    const d = dx * dx + dz * dz;
    if (d < distance) {
      nearest = i;
      distance = d;
    }
  }
  const risk = s.mode === "risk";
  const offset = risk ? length(landingX - s.jackpotX, landingZ - s.jackpotZ) : Math.sqrt(distance);
  const jackpot = risk
    ? { x: s.jackpotX, z: s.jackpotZ, r: pile.seats[s.jackpotSlot ?? CENTRE]!.r }
    : null;
  const contact = grasp(pile, landingX, landingZ, speed, nearest, filled, jackpot);
  const slot = risk || contact.status === "miss" ? null : nearest;
  return { landingX, landingZ, speed, offset, nearest, slot, ...contact };
}

export function evaluateLanding(s: SimState, filled: readonly boolean[] = fullPile) {
  const attempt = evaluateAttempt(s, filled);
  if (attempt.slot !== null && !filled[attempt.slot]) {
    return { ...attempt, status: "miss", grip: 0, slot: null, slipAt: null } as const;
  }
  return attempt;
}

export function sceneFields(
  s: SimState,
  filled?: readonly boolean[],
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
  | "pile"
  | "knock"
> {
  const { landingX, landingZ, grip } = evaluateLanding(s, filled);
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
    pile: s.pile,
    knock: s.knock,
    players: s.players.map(({ level, charge, push }) => ({ level, charge, push })),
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
