import {
  CHUTE,
  RAIL_HALF_DEPTH,
  RAIL_HALF_WIDTH,
  SLOTS,
  type Direction,
  type Phase,
  type Prize,
  type SceneState,
  type ToyShape,
} from "../../../shared/contract";
import { PHASE_MS } from "../../../shared/timing";
import { pileFor } from "../../../shared/pile";
import { GLASS, ROPE, swingStep } from "../../../shared/swing";
import { idleState } from "../idle";
import { clamp, smooth } from "../kit/motion";
import { WAY } from "../stage";

export const PHASES: readonly Phase[] = [
  "attract", "aiming", "plunging", "grabbing", "lifting", "carrying", "dropping",
  "slipped", "unwrapping", "deciding", "risking", "coal", "snatched",
];
/** `show` runs every phase in a loop; `play` is one good round, for filming. */
export type Script = Phase | "show" | "play";
export const TOYS: readonly ToyShape[] = [
  "mug", "hat", "gadget", "plush", "bottle", "shoe", "tool", "food", "vehicle", "box",
];
const COLORS = ["#ff5a4f", "#2fa7a0", "#ffb52e", "#c98a52", "#4b7bec", "#8b5cf6", "#e8543f", "#d98a4a", "#e03a4e", "#3cb371"];
export const toyPrize = (index: number): Prize => {
  const i = ((index % TOYS.length) + TOYS.length) % TOYS.length;
  return { name: `Sample ${TOYS[i]}`, cents: 4900 + i * 1700, shape: TOYS[i]!, color: COLORS[i]! };
};

type Beat = {
  phase: Phase;
  seconds: number;
  /** Progress runs from 0 to this; leave out for open-ended phases. */
  to?: number;
  slot?: number | null;
  /** He has hold of something. */
  got?: boolean;
  /** Keeps the finished pose on screen. */
  linger?: number;
  /** Big, silly swings. */
  wild?: boolean;
  elf?: Direction;
  /** A try at the glowing box that misses. */
  miss?: boolean;
  stay?: boolean;
};
/** One yell: wind up, then a kick that carries the trolley this far. */
type Yell = { at: number; way: Direction; far: number };

const WINDUP = 0.55;
const aim = (slot: number, seconds: number, more: Partial<Beat> = {}): Beat => ({ phase: "aiming", seconds, slot, ...more });
/** The game's own lengths, so what the demo shows is what players get. */
const beat = (phase: keyof typeof PHASE_MS, slot: number | null, more: Partial<Beat> = {}): Beat => ({
  phase, seconds: PHASE_MS[phase] / 1000, to: 1, slot, ...more,
});
const plunge = (slot: number | null, more: Partial<Beat> = {}): Beat[] => [
  beat("plunging", slot, more),
  beat("grabbing", slot, { got: slot !== null, ...more }),
];
const lift = (slot: number | null, more: Partial<Beat> = {}) => beat("lifting", slot, { got: slot !== null, ...more });
const carry = (slot: number | null, more: Partial<Beat> = {}) => beat("carrying", slot, { got: true, ...more });
const release = (slot: number | null) => beat("dropping", slot, { got: true });
const unwrap = (slot: number | null) => beat("unwrapping", slot);
const slip = (slot: number, more: Partial<Beat> = {}) => beat("slipped", slot, { linger: 0.6, stay: true, ...more });
const coal = (more: Partial<Beat> = {}) => ({ ...beat("coal", null, more), slot: undefined });
const steal = (slot: number, more: Partial<Beat> = {}) => beat("snatched", slot, { stay: true, ...more });
const good = (slot: number): Beat[] => [...plunge(slot), lift(slot), carry(slot), release(slot), unwrap(slot)];
const missBox: Beat[] = [...plunge(null, { miss: true }), lift(null, { miss: true })];

const SHOW: Beat[] = [
  { phase: "attract", seconds: 5 },
  aim(9, 8, { elf: "left" }), ...good(9),
  { phase: "deciding", seconds: 4.5, slot: 9 },
  { phase: "risking", seconds: 5.5 }, ...missBox,
  coal(),
  aim(0, 6.5, { wild: true }), ...plunge(0), lift(0), carry(0, { to: 0.45, seconds: 0.54 }), slip(0),
  aim(11, 5, { elf: "forward" }), ...plunge(11, { got: false }).slice(0, 1),
  steal(11),
];
/** About twelve seconds, and it ends on the reveal. */
const PLAY: Beat[] = [
  { phase: "attract", seconds: 1.1 },
  aim(12, 4.1), ...plunge(12), lift(12), carry(12), release(12),
  { ...unwrap(12), linger: 1e9 },
];

const LOOPS: Record<Phase, Beat[]> = {
  attract: [{ phase: "attract", seconds: 1e9 }],
  aiming: [aim(9, 8, { elf: "left" }), aim(12, 7, { elf: "forward" }), aim(1, 7, { wild: true })],
  plunging: [aim(6, 1.6), { ...plunge(6)[0]!, linger: 1 }],
  grabbing: [aim(7, 1.6), plunge(7)[0]!, { ...plunge(7)[1]!, linger: 1.2 }],
  lifting: [aim(9, 1.6), ...plunge(9), { ...lift(9), linger: 0.8 }, aim(8, 1.4), ...plunge(null), { ...lift(null), linger: 0.8 }],
  carrying: [aim(4, 1.8), ...plunge(4), lift(4), { ...carry(4), linger: 0.8 }],
  dropping: [aim(12, 1.8), ...plunge(12), lift(12), carry(12), { ...release(12), linger: 1.2 }],
  slipped: [aim(4, 1.8), ...plunge(4), lift(4), carry(4, { to: 0.5, seconds: 0.6 }), slip(4), aim(8, 1.4), ...plunge(8), { ...lift(8), to: 0.6, seconds: 0.48 }, slip(8)],
  unwrapping: [aim(1, 1.6), ...good(1).slice(0, -1), { ...unwrap(1), linger: 2 }],
  deciding: [aim(6, 1.4), ...good(6), { phase: "deciding", seconds: 1e9 }],
  risking: [{ phase: "risking", seconds: 1e9 }],
  coal: [{ phase: "risking", seconds: 1.5 }, ...missBox, coal({ linger: 1 }), aim(7, 1)],
  snatched: [aim(9, 1.8), plunge(9)[0]!, steal(9, { linger: 1 }), aim(9, 1)],
};
const SCRIPTS: Record<Script, Beat[]> = { ...LOOPS, show: SHOW, play: PLAY };
/** A kick lasts 12 ticks, and with the game's drag carries the trolley this far at full force. */
const KICK = (12 * 2.52) / 0.06 / 60;

/** Plays made-up rounds with the game's own pendulum, so the scene can be built without it. */
export class Puppeteer {
  state: SceneState = structuredClone(idleState);
  /** Pinned values win over the script. */
  pins: Partial<SceneState> = {};
  prizeIndex = 0;
  time = 0;
  private beats: Beat[] = SHOW;
  private index = 0;
  private clock = 0;
  private spare = 0;
  private velocity = { x: 0, z: 0 };
  private turn = { x: 0, z: 0 };
  private from = { x: 0, z: 0 };
  private yells: Yell[] = [];
  private restock: number[] = SLOTS.map(() => 0);

  private get seats() {
    return pileFor(this.state.pile).seats;
  }

  play(what: Script) {
    this.beats = SCRIPTS[what];
    this.index = 0;
    this.clock = 0;
    this.pins = {};
    this.restock.fill(0);
    if (what === "play") {
      this.prizeIndex = 2;
      Object.assign(this.state, structuredClone(idleState));
      this.velocity.x = this.velocity.z = this.turn.x = this.turn.z = 0;
    }
    this.begin();
  }

  /** The demo's sliders: pins a swing or a trolley position, and the landing that goes with it. */
  lean(swing: number) {
    Object.assign(this.pins, { swingX: swing, landingX: (this.pins.trolleyX ?? this.state.trolleyX) + swing * ROPE });
  }

  slide(x: number) {
    Object.assign(this.pins, { trolleyX: x, landingX: x + (this.pins.swingX ?? 0) * ROPE });
  }

  private begin() {
    const beat = this.beats[this.index]!;
    const { state } = this;
    if (beat.phase === "unwrapping") this.prizeIndex++;
    this.from.x = state.trolleyX;
    this.from.z = state.trolleyZ;
    this.yells = [];
    if (beat.phase !== "aiming" || beat.slot == null) return;
    const goal = this.seats[beat.slot]!;
    let { x, z } = this.from;
    let at = 0.35;
    const yell = (way: Direction, far: number, wait = 1.05) => {
      if (far < 0.05) return;
      this.yells.push({ at, way, far });
      const [wx, wz] = WAY[way];
      x += wx * far;
      z += wz * far;
      at += wait;
    };
    const go = (toX: number, toZ: number, wait?: number) => {
      yell(toX > x ? "right" : "left", Math.abs(toX - x), wait);
      yell(toZ > z ? "back" : "forward", Math.abs(toZ - z), wait);
    };
    if (beat.wild) {
      go(4, z, 0.95);
      go(-3.8, z, 0.95);
      go(x, -2, 0.8);
      go(2, z, 0.95);
    } else if (beat.elf) {
      // Lines up early, so there is something for the elf to ruin.
      go(goal.x, goal.z);
      at = Math.max(at, 4.6);
      const [ex, ez] = WAY[beat.elf];
      x = clamp(x + ex * 2.3, -RAIL_HALF_WIDTH, RAIL_HALF_WIDTH);
      z = clamp(z + ez * 2.3, -RAIL_HALF_DEPTH, RAIL_HALF_DEPTH);
    }
    go(goal.x, goal.z);
  }

  step(rawDt: number) {
    // The game runs 60 ticks a second whatever the screen does.
    this.spare = Math.min(0.1, this.spare + rawDt);
    while (this.spare >= 1 / 60 - 1e-9) {
      this.spare -= 1 / 60;
      this.tick(1 / 60);
    }
  }

  private tick(dt: number) {
    this.time += dt;
    this.clock += dt;
    let beat = this.beats[this.index]!;
    if (this.clock > beat.seconds + (beat.linger ?? 0)) {
      if (beat.slot != null && (beat.phase === "dropping" || beat.phase === "snatched")) this.restock[beat.slot] = 3;
      this.index = (this.index + 1) % this.beats.length;
      this.clock = 0;
      this.begin();
      beat = this.beats[this.index]!;
    }
    const s = this.state;
    const t = this.clock;
    s.phase = beat.phase;
    s.progress = beat.to === undefined ? 0 : beat.to * clamp(t / beat.seconds);
    s.targetSlot = beat.slot != null && beat.phase !== "aiming" ? beat.slot : null;
    s.holding = Boolean(beat.got) && (beat.phase !== "grabbing" || s.progress > 0.4) && !(beat.phase === "dropping" && s.progress > 0.12);
    s.prize = beat.phase === "unwrapping" || beat.phase === "deciding" ? toyPrize(this.prizeIndex) : null;

    const pilot = { level: 0, charge: 0, push: null as Direction | null };
    let forceX = 0;
    let forceZ = 0;
    if (beat.phase === "aiming" || beat.phase === "risking") {
      for (const yell of this.yells) {
        const u = t - yell.at;
        if (u > 0 && u < WINDUP) {
          pilot.charge = u / WINDUP;
          pilot.level = 0.35 + (0.65 * u) / WINDUP;
        } else if (u >= WINDUP && u < WINDUP + 0.45) {
          pilot.push = yell.way;
          pilot.level = 1 - (u - WINDUP) * 1.6;
          if (u < WINDUP + 0.2) {
            const power = yell.far / KICK;
            forceX += WAY[yell.way][0] * power;
            forceZ += WAY[yell.way][1] * power;
          }
        }
      }
      if (beat.phase === "risking") {
        forceX += clamp((s.jackpotX - s.trolleyX) * 0.04, -0.2, 0.2);
        forceZ += clamp((s.jackpotZ - s.trolleyZ) * 0.04, -0.2, 0.2);
      } else if (beat.slot != null && t > beat.seconds - 1.2) {
        const goal = this.seats[beat.slot]!;
        forceX += clamp((goal.x - s.trolleyX) * 0.07, -0.1, 0.1);
        forceZ += clamp((goal.z - s.trolleyZ) * 0.07, -0.1, 0.1);
      }
    }
    s.players = [pilot];

    // Winds up for a second, shoves for a fifth of one, just like the game's.
    const elfAt = 3.6;
    s.elf.visible = Boolean(beat.elf);
    s.elf.windup = beat.elf ? clamp(t - elfAt + 1) * (t < elfAt + 0.2 ? 1 : 0) : 0;
    if (beat.elf) {
      s.elf.dir = beat.elf;
      if (t >= elfAt && t < elfAt + 0.2) {
        forceX += WAY[beat.elf][0] * 0.27;
        forceZ += WAY[beat.elf][1] * 0.27;
      }
    }

    if (beat.phase === "carrying") {
      const u = smooth(0, 1, s.progress);
      s.trolleyX = this.from.x + (CHUTE.x - this.from.x) * u;
      s.trolleyZ = this.from.z + (CHUTE.z - this.from.z) * u;
      this.velocity.x = this.velocity.z = 0;
    } else if (beat.phase === "attract") {
      s.trolleyX += (0 - s.trolleyX) * dt * 3;
      s.trolleyZ += (0 - s.trolleyZ) * dt * 3;
    }
    for (const axis of ["X", "Z"] as const) {
      const key = axis === "X" ? "x" : "z";
      const limit = axis === "X" ? RAIL_HALF_WIDTH : RAIL_HALF_DEPTH;
      const was = this.velocity[key];
      let now = clamp(was * 0.94 + (axis === "X" ? forceX : forceZ) * 2.52, -26, 26);
      let at = s[`trolley${axis}`] + now * dt;
      if (Math.abs(at) > limit) {
        at = Math.sign(at) * limit;
        now = -Math.sign(at) * 3;
      }
      s[`trolley${axis}`] = at;
      this.velocity[key] = now;
      const bob = { swing: s[`swing${axis}`], turn: this.turn[key] };
      const speed = swingStep(bob, at, now, was, GLASS[key], dt);
      if (speed > 1.2) {
        const side = Math.sign(at + bob.swing * ROPE);
        s.knock = { count: (s.knock?.count ?? 0) + 1, speed, x: key === "x" ? side : 0, z: key === "z" ? side : 0, on: "glass" };
      }
      this.turn[key] = bob.turn;
      s[`swing${axis}`] = bob.swing;
      if (beat.phase !== "grabbing" && beat.phase !== "plunging") s[`landing${axis}`] = s[`trolley${axis}`] + s[`swing${axis}`] * ROPE;
    }
    if (beat.phase === "plunging" && beat.slot != null) {
      const goal = this.seats[beat.slot]!;
      const sure = smooth(0, 0.8, s.progress);
      s.landingX += (goal.x - s.landingX) * sure;
      s.landingZ += (goal.z - s.landingZ) * sure;
    }
    if (beat.slot != null) s.jackpotSlot = beat.slot;
    if (!beat.miss) {
      s.jackpotX = (Math.abs(100 - ((this.time * 60) % 200)) - 50) * 0.08;
      s.jackpotZ = 0;
    }

    let offset = 9;
    let near = 0;
    this.seats.forEach((slot, i) => {
      const d = Math.hypot(slot.x - s.landingX, slot.z - s.landingZ);
      if (d < offset) [offset, near] = [d, i];
    });
    const best = { 1: 0.9, 2: 0.75, 3: 0.55 }[SLOTS[near]!.tier];
    const speed = Math.hypot(this.velocity.x + this.turn.x * ROPE, this.velocity.z + this.turn.z * ROPE);
    s.grip = offset > 0.75 ? 0 : Math.max(0.05, best * (1 - 0.8 * offset - (0.4 * Math.min(26, speed)) / 26));

    const removed: readonly Phase[] = ["lifting", "carrying", "dropping", "unwrapping", "deciding", "snatched", "slipped"];
    s.slots = SLOTS.map(({ tier }, i) => {
      this.restock[i] = Math.max(0, this.restock[i]! - dt);
      const taken = i === beat.slot && removed.includes(beat.phase);
      return { tier, filled: beat.phase !== "risking" && !beat.miss && !taken && this.restock[i] === 0 };
    });
    Object.assign(s, structuredClone(this.pins));
  }
}
