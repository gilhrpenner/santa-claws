import { Quaternion, Vector3 } from "three";
import {
  CHUTE,
  SLOTS,
  type Direction,
  type Phase,
  type Prize,
  type SceneState,
  type Tier,
} from "../../shared/contract";
import { clamp, ease, easeOutBack, mix, smooth, Spring } from "./kit/motion";

/** World measurements. x runs left to right, y up from the cabinet floor, z towards the player. */
export const INNER_X = 6;
export const INNER_Z = 4.35;
/** The snow the machine stands on. */
export const GROUND = -4.2;
/** The hole the prizes fall down, and the clear guard that keeps the pile out of it. */
export const PIT = { x0: -4.15, x1: -1.05, z0: 1.05, z1: 4.05 } as const;
export const GUARD = { x: -0.92, z: 0.92, height: 1.75 } as const;
/** Where a dropped present ends up: in the snow outside the prize door. */
export const DOORSTEP = { x: CHUTE.x, z: 8.3 } as const;

/** Santa turns about his hips. All of these are in his own units, before `layout.size`. */
export const HIP = 0.35;
export const YOKE = 3.45;
/** Hips to the top of his head, which is what lands on a present. */
const CROWN = 3.02;
const HALF = 1.42;
/** He looks towards the camera, which stands a little to the left. */
export const FACING = -0.17;
/** The game's pendulum: landing = trolley + swing x rope. */
const ROPE = 2.6;

export const PRESENT: Record<Tier, readonly [number, number, number]> = {
  1: [1.12, 0.84, 0.96],
  2: [1.14, 1.0, 1.0],
  3: [1.2, 1.12, 1.06],
};
export const JACKPOT = { w: 1.62, h: 1.24 } as const;

/** Tissue paper under the toys. It climbs towards the back, so every row can be seen. */
export const mound = (x: number, z: number) =>
  0.1 +
  1.6 * smooth(3.4, -3.6, z) +
  0.3 * smooth(3.6, 6, Math.abs(x)) * smooth(3.5, -1, z) +
  0.07 * Math.sin(x * 1.3 + z * 0.9) * Math.cos(z * 1.1 - x * 0.4);

const inPit = (x: number, z: number) => x < GUARD.x && z > GUARD.z;

/** Roughly where the top of the heap is. */
export const pileHeight = (x: number, z: number) => (inPit(x, z) ? GUARD.height : mound(x, z) + 0.55);

const seatOf = (i: number, tier: Tier) => {
  const { x, z } = SLOTS[i]!;
  return mound(x, z) + 0.36 + PRESENT[tier][1] / 2;
};

export type Layout = {
  /** 0 is a wide window, 1 a tall phone, where the machine grows upwards to use the room. */
  tall: number;
  railY: number;
  /** Height of his hips when he hangs still. */
  hangY: number;
  size: number;
};

export const layoutFor = (tall: number): Layout => {
  const size = mix(1.13, 1.28, tall);
  const railY = mix(10.6, 12.6, tall);
  return { tall, railY, size, hangY: railY - 0.5 - YOKE * size };
};

export const WAY: Record<Direction, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  forward: [0, -1],
  back: [0, 1],
};

export type SlotView = {
  tier: Tier;
  /** Middle of the box, so it can tumble. */
  at: Vector3;
  turn: Quaternion;
  scale: number;
  squash: number;
  held: number;
  shown: boolean;
};

export type Burst =
  | { kind: "snow" | "soot" | "steam" | "confetti" | "coal" | "pow" | "sparkle"; at: Vector3; power: number }
  | { kind: "paper"; at: Vector3; power: number; tier: Tier | 4 };

/** Phases that can still be about the glowing box once it has been offered. */
const RISK_FOLLOWERS: readonly Phase[] = [
  "plunging", "grabbing", "lifting", "carrying", "dropping", "unwrapping", "slipped", "coal",
];
const AIMING: readonly Phase[] = ["attract", "aiming", "risking", "plunging", "grabbing"];
const HOLDING: readonly Phase[] = ["grabbing", "lifting", "carrying", "dropping"];

const UP = new Vector3(0, 1, 0);
const RIGHT = new Vector3(1, 0, 0);
const v = new Vector3();
const q = new Quaternion();
const restTurn = (i: number) => new Quaternion().setFromAxisAngle(UP, Math.sin(i * 2.3) * 0.3);
const REST_TURN = SLOTS.map((_, i) => restTurn(i));

/**
 * Turns game state into where everything stands this frame. It only reads the state; anything
 * the state does not say (dizziness, dust, who is mid-fall) is remembered here. Positions follow
 * `progress`; reactions run on this class's own clock, so short phases still get their joke.
 */
export class Stage {
  layout = layoutFor(0);
  state!: SceneState;
  time = 0;
  dt = 0;
  /** Seconds in the current phase. */
  since = 0;
  phase: Phase = "attract";
  progress = 0;
  bursts: Burst[] = [];
  shake = 0;

  santa = {
    at: new Vector3(0, 5, 0),
    v: new Vector3(),
    a: new Vector3(),
    /** Follows the cable. */
    lean: new Quaternion(),
    /** Lean plus the turn about the cable: the yoke. */
    yoke: new Quaternion(),
    /** The yoke plus the somersault: Santa himself. */
    body: new Quaternion(),
    /** 0 upright, 1 head down with his face still to the camera. */
    dive: 0,
    squash: 0,
    /** How hard he is squashed against the glass, and which way. */
    press: 0,
    pressX: 0,
    pressZ: 0,
  };
  drop = 0;
  /** 0 with the claw open, 1 snapped shut. */
  grip = 0;
  charge = 0;
  level = 0;
  /** Eased direction of the pilot's push. */
  push = { x: 0, z: 0 };
  blast = 0;
  dizzy = 0;
  soot = 0;
  risky = false;
  carry: "nothing" | "present" | "jackpot" = "nothing";
  /** Middle of whatever he hugs, or would hug. */
  hold = new Vector3();
  /** The same spot in his own space, before scaling, measured from the hips. */
  hug = new Vector3();
  slots: SlotView[] = SLOTS.map((slot, i) => ({
    tier: slot.tier,
    at: new Vector3(slot.x, seatOf(i, slot.tier), slot.z),
    turn: REST_TURN[i]!.clone(),
    scale: 1, squash: 0, held: 0, shown: true,
  }));
  toy = { prize: null as Prize | null, at: new Vector3(), scale: 0, opened: false };
  /** The wrapped present on its way from the snow to the spotlight. */
  reveal = 0;
  jackpot = { at: new Vector3(0, -3, 0), turn: new Quaternion(), shown: 0, held: 0, excite: 0, open: 0 };
  /** The prize door's flap, 0 shut to 1 wide open. */
  flap = 0;
  thief = { shown: false, base: new Vector3(), hand: new Vector3(), side: 1, grab: 0, wave: 0 };
  elf = { shown: 0, at: new Vector3(), dir: "left" as Direction, windup: 0, shove: 0, hit: false, side: 1 };
  /** 1 frames the play field, 0 the whole machine. */
  focus = 0;
  /** Pushes in on the grab. */
  close = 0;

  private first = true;
  private slide = new Vector3();
  private last = new Vector3();
  private lastRaw = new Vector3();
  private lastTrolley = { x: 0, z: 0, vx: 0, vz: 0 };
  private swayX = new Spring(0, 18, 3);
  private swayZ = new Spring(0, 18, 3);
  private squash = new Spring(0, 190, 11);
  private carried = -1;
  private filled: boolean[] = [];
  private popped: number[] = SLOTS.map(() => 9);
  private dropFrom = 0;
  private diveFrom = 0;
  private landY = 4;
  private spin = 1;
  private from = new Vector3();
  private fromTurn = new Quaternion();
  private lastCharge = 0;
  private landed = false;
  private swingPeak = 0;
  private lastSwing = 0;
  private boxAt = new Vector3();
  private freed = false;

  burst(burst: Burst) {
    if (this.bursts.length < 24) this.bursts.push(burst);
  }

  /** Where the wrapped present is opened: in front of the glass, on the free side. */
  spotlight(out: Vector3) {
    const { tall } = this.layout;
    const side = this.santa.at.x > 1 ? -1 : 1;
    return out.set(side * mix(1.7, 1.25, tall), mix(2.7, 2.1, tall), mix(7.6, 7, tall));
  }

  update(state: SceneState, rawDt: number) {
    const dt = clamp(rawDt, 0, 0.05);
    const first = this.first;
    this.first = false;
    this.state = state;
    this.dt = dt;
    this.time += dt;
    const changed = first || state.phase !== this.phase;
    const before = this.phase;
    this.progress = clamp(state.progress);
    if (changed) {
      this.phase = state.phase;
      this.since = 0;
      this.enter(before, first);
    } else this.since += dt;

    this.effort(dt);
    this.moveSanta(dt, first, changed);
    this.moveSlots(dt, first);
    this.movePrizes(dt);
    this.moveThief();
    this.moveElf(dt);
    this.shake = ease(this.shake, 0, 6, dt);

    const { phase } = this;
    // Back for the whole machine while a present comes out of it, in for everything else.
    const whole = phase === "attract" || phase === "dropping" || (phase === "unwrapping" && this.reveal < 0.12);
    this.focus = first ? Number(!whole) : ease(this.focus, whole ? 0 : 1, phase === "attract" ? 1.6 : 3, dt);
    const intimate = phase === "grabbing" || (phase === "plunging" && this.progress > 0.5) || (phase === "lifting" && this.progress < 0.35);
    this.close = ease(this.close, intimate ? 1 : 0, intimate ? 5 : 2.4, dt);
  }

  private enter(before: Phase, first: boolean) {
    const { phase, state, santa } = this;
    // After the glowing box appears, a plunge with no slot is a plunge at the box.
    if (phase === "risking") this.risky = true;
    else if (!RISK_FOLLOWERS.includes(phase) || state.targetSlot !== null) this.risky = false;
    this.landed = false;
    this.dropFrom = first ? 0 : this.drop;
    this.diveFrom = first ? 0 : santa.dive;
    // He somersaults with his head towards the middle, so his boots have room by the glass.
    if (phase === "plunging") this.spin = santa.at.x > 0 ? -1 : 1;

    if (HOLDING.includes(phase) || phase === "slipped" || phase === "snatched" || phase === "unwrapping") {
      if (state.targetSlot !== null) this.carried = state.targetSlot;
    } else this.carried = -1;

    const slot = this.slots[this.carried];
    if (phase === "slipped" || phase === "snatched" || phase === "dropping") {
      const box = this.risky ? this.jackpot : slot;
      if (box) {
        this.from.copy(box.at);
        this.fromTurn.copy(box.turn);
      }
    }
    if (phase === "slipped" && slot && slot.held < 0.5 && first) this.from.copy(this.hold);
    if (phase === "dropping") this.freed = false;
    if (phase === "unwrapping") {
      this.toy.opened = false;
      this.toy.scale = 0;
      this.reveal = 0;
      const box = this.risky ? this.jackpot : slot;
      // Straight from his arms, if the game skipped the chute.
      if (box && before === "dropping") this.from.set(DOORSTEP.x, GROUND + 0.55, DOORSTEP.z);
      else if (box) this.from.copy(first ? this.hold : box.at);
      this.fromTurn.copy(box?.turn ?? q.identity());
    }
  }

  private effort(dt: number) {
    const pilot = this.state.players[0];
    const active = this.phase === "aiming" || this.phase === "risking";
    const charge = active ? clamp(pilot?.charge ?? 0) : 0;
    const level = active ? clamp(pilot?.level ?? 0) : 0;
    if (this.lastCharge - charge > 0.12) {
      this.blast = clamp(0.45 + this.lastCharge * 0.6);
      this.burst({ kind: "steam", at: this.santa.at.clone().add(v.set(0, 1.2, 1.4)), power: this.lastCharge });
    }
    this.lastCharge = charge;
    this.charge = ease(this.charge, charge, 22, dt);
    this.level = ease(this.level, level, 16, dt);
    this.blast = ease(this.blast, 0, 3.4, dt);
    const [px, pz] = active && pilot?.push ? WAY[pilot.push] : [0, 0];
    this.push.x = ease(this.push.x, px, 13, dt);
    this.push.z = ease(this.push.z, pz, 13, dt);

    // Each hard turn of the pendulum scrambles him a little more.
    const swing = Math.hypot(this.state.swingX, this.state.swingZ);
    if (swing > this.lastSwing) this.swingPeak = swing;
    else if (this.swingPeak > 0.5 && this.phase === "aiming") {
      this.dizzy = clamp(this.dizzy + (this.swingPeak - 0.35) * 1.1);
      this.swingPeak = 0;
    }
    this.lastSwing = swing;
    this.dizzy = Math.max(0, this.dizzy - dt * 0.42);
  }

  private moveSanta(dt: number, first: boolean, changed: boolean) {
    const { state, phase, progress: p, layout, santa } = this;
    const { size, railY, hangY } = layout;
    if (phase === "plunging") {
      // A gulp upwards, the tumble, then gravity.
      this.drop = p < 0.16 ? -0.09 * Math.sin((p / 0.16) * Math.PI) : ((p - 0.16) / 0.84) ** 2.1;
      santa.dive = Math.max(this.diveFrom * (1 - p), smooth(0.06, 0.68, p));
      this.grip = 0;
    } else if (phase === "grabbing") {
      this.drop = 1;
      santa.dive = 1;
      this.grip = easeOutBack(smooth(0.04, 0.42, p), 1.4);
    } else if (phase === "lifting") {
      this.drop = 1 - smooth(0.04, 0.92, p);
      santa.dive = 1 - smooth(0.32, 0.88, p);
      this.grip = 1;
    } else if (phase === "slipped" || phase === "snatched") {
      const go = phase === "slipped" ? smooth(0.2, 1, p) : smooth(0.55, 1, p);
      this.drop = this.dropFrom * (1 - go);
      santa.dive = this.diveFrom * (1 - go);
      this.grip = ease(this.grip, 0, 14, dt);
    } else if (phase === "dropping") {
      this.drop = ease(this.drop, 0, 8, dt);
      santa.dive = ease(santa.dive, 0, 8, dt);
      this.grip = Math.min(this.grip, 1 - smooth(0.04, 0.14, p));
    } else {
      this.drop = first ? 0 : ease(this.drop, 0, 5, dt);
      santa.dive = first ? 0 : ease(santa.dive, 0, 7, dt);
      this.grip = phase === "carrying" ? 1 : ease(this.grip, 0, 8, dt);
    }

    // While the game aims, its landing point is the truth. Afterwards he swings on his own.
    const trolley = this.lastTrolley;
    if (AIMING.includes(phase)) {
      this.swayX.x = state.landingX - state.trolleyX;
      this.swayZ.x = state.landingZ - state.trolleyZ;
      this.swayX.v = this.swayZ.v = 0;
    } else if (dt > 0) {
      const jump = first || changed;
      const vx = jump ? 0 : clamp((state.trolleyX - trolley.x) / dt, -12, 12);
      const vz = jump ? 0 : clamp((state.trolleyZ - trolley.z) / dt, -12, 12);
      if (!jump) {
        this.swayX.v -= (vx - trolley.vx) * 0.3;
        this.swayZ.v -= (vz - trolley.vz) * 0.3;
      }
      trolley.vx = vx;
      trolley.vz = vz;
      this.swayX.step(0, dt);
      this.swayZ.step(0, dt);
    }
    trolley.x = state.trolleyX;
    trolley.z = state.trolleyZ;

    const reachX = INNER_X - HALF * size;
    const reachZ = INNER_Z - 1.28 * size;
    const wantX = state.trolleyX + this.swayX.x;
    const wantZ = state.trolleyZ + this.swayZ.x;
    const x = clamp(wantX, -reachX, reachX);
    const z = clamp(wantZ, -reachZ, reachZ);
    const rope = railY - hangY;
    const off = Math.min(rope * 0.86, Math.hypot(x - state.trolleyX, z - state.trolleyZ));
    // The winch pays out a little as he swings, so his face never disappears behind the sign.
    const hung = hangY + (rope - Math.sqrt(rope * rope - off * off)) * 0.42;
    if (phase === "plunging" || phase === "grabbing" || first) this.landY = this.landing(x, z);
    const y = mix(hung, this.landY, this.drop);

    // When the story jumps, glide there instead of blinking across the machine.
    v.set(x, y, z);
    if (!first && (changed || v.distanceTo(this.lastRaw) > 1.4)) this.slide.copy(santa.at).sub(v);
    this.lastRaw.copy(v);
    this.slide.multiplyScalar(Math.exp(-7 * dt));
    santa.at.copy(v).add(this.slide);
    santa.at.x = clamp(santa.at.x, -reachX, reachX);
    santa.at.z = clamp(santa.at.z, -reachZ, reachZ);

    const overX = wantX - x;
    const overZ = wantZ - z;
    const hard = clamp(Math.hypot(overX, overZ) * 0.9) * (1 - clamp(this.drop));
    santa.press = ease(santa.press, hard, 14, dt);
    if (hard > 0.02) {
      const len = Math.hypot(overX, overZ);
      santa.pressX = overX / len;
      santa.pressZ = overZ / len;
    }

    v.set(state.trolleyX - santa.at.x, railY - santa.at.y, state.trolleyZ - santa.at.z).normalize();
    santa.lean.setFromUnitVectors(UP, v);
    const spun = santa.dive * Math.PI * this.spin;
    santa.yoke.copy(santa.lean).multiply(q.setFromAxisAngle(UP, FACING * (1 - 0.2 * santa.dive) + spun));
    santa.body.copy(santa.yoke).multiply(q.setFromAxisAngle(RIGHT, santa.dive * Math.PI));

    if (this.drop > 0.985 && !this.landed && (phase === "plunging" || phase === "grabbing")) {
      this.landed = true;
      this.squash.v -= 8;
      this.shake = 0.55;
      this.burst({ kind: "snow", at: v.set(santa.at.x, this.landY - CROWN * size, santa.at.z).clone(), power: 1.1 });
    }

    if (dt > 0) {
      const speed = v.copy(santa.at).sub(this.last).divideScalar(dt).clampLength(0, 40);
      if (first) speed.set(0, 0, 0);
      const k = 1 - Math.exp(-18 * dt);
      const was = santa.v.clone();
      santa.v.lerp(speed, k);
      santa.a.lerp(was.subVectors(santa.v, was).divideScalar(dt), 1 - Math.exp(-12 * dt));
      santa.squash = clamp(this.squash.step(clamp(-santa.v.y * 0.012, -0.12, 0.2), dt), -0.3, 0.3);
    }
    this.last.copy(santa.at);

    // Under his hat when he is head down, in front of his belly when he is not. The present
    // travels round the front of his face between the two.
    const angle = mix(-0.76, Math.PI / 2, smooth(0, 1, santa.dive));
    const reach = mix(2.2, 2.3, santa.dive);
    this.hug.set(0, 1.25 + Math.sin(angle) * reach, Math.cos(angle) * reach);
    this.hold.copy(this.hug).multiplyScalar(size)
      .applyQuaternion(santa.body).add(santa.at);
  }

  /** Height of his hips when his head touches down at this spot. */
  private landing(x: number, z: number) {
    const { state, layout, jackpot } = this;
    const target = state.targetSlot === null ? undefined : this.slots[state.targetSlot];
    let top = pileHeight(x, z) + 0.1;
    // Where the present stands, not where it is: by now he may be holding it.
    if (target && this.filledIn(state.targetSlot!)) top = seatOf(state.targetSlot!, target.tier) + PRESENT[target.tier][1] / 2 + 0.05;
    else if (this.risky && Math.hypot(jackpot.at.x - x, jackpot.at.z - z) < 1.2) top = this.boxY() + JACKPOT.h / 2 + 0.1;
    return top + CROWN * layout.size;
  }

  private filledIn(i: number) {
    return this.carried === i || (this.state.slots[i]?.filled ?? false);
  }

  private boxY() {
    return pileHeight(this.boxAt.x, this.boxAt.z) + 0.25 + JACKPOT.h / 2;
  }

  /** Down the hole, out of the door and into the snow. */
  private tumble(p: number, at: Vector3, turn: Quaternion, half: number) {
    const { from, fromTurn } = this;
    const mouth = 0.6;
    const t = clamp((p - 0.1) / 0.9);
    if (t < 0.4) {
      const u = t / 0.4;
      at.set(mix(from.x, CHUTE.x, smooth(0, 0.5, u)), mix(from.y, GROUND + 1.35, u * u), mix(from.z, CHUTE.z, smooth(0, 0.5, u)));
      turn.copy(fromTurn).multiply(q.setFromAxisAngle(RIGHT, u * u * 0.9));
    } else {
      const u = (t - 0.4) / 0.6;
      const roll = 1 - (1 - u) ** 1.8;
      at.x = CHUTE.x;
      at.z = mix(CHUTE.z, DOORSTEP.z, roll);
      // Slides down the ramp, then two small hops in the snow.
      const ramp = mix(GROUND + 1.35, GROUND + half, smooth(0, mouth, u));
      const hop = u > mouth - 0.12 ? Math.abs(Math.sin(((u - mouth + 0.12) / (1.12 - mouth)) * Math.PI * 2)) * 0.45 * (1 - u) : 0;
      at.y = ramp + hop;
      turn.copy(fromTurn).multiply(q.setFromAxisAngle(RIGHT, mix(0.9, Math.PI * 2, roll)));
    }
    const out = smooth(0.42, 0.5, t) * (1 - smooth(0.72, 0.95, t));
    this.flap = Math.max(this.flap, out);
    if (t > 0.4 && !this.landed) {
      this.landed = true;
      this.shake = 0.2;
    }
    if (t > 0.78 && !this.freed) {
      this.freed = true;
      this.burst({ kind: "snow", at: v.set(DOORSTEP.x, GROUND + 0.1, DOORSTEP.z - 0.4).clone(), power: 1.2 });
    }
  }

  private moveSlots(dt: number, first: boolean) {
    const { state, phase, progress, slots, santa } = this;
    this.flap = ease(this.flap, 0, 5, dt);
    const holding = state.holding && HOLDING.includes(phase);
    this.carry = holding ? (this.risky ? "jackpot" : this.carried >= 0 ? "present" : "nothing") : "nothing";

    slots.forEach((slot, i) => {
      const info = state.slots[i];
      const filled = info?.filled ?? false;
      slot.tier = info?.tier ?? SLOTS[i]!.tier;
      const seat = seatOf(i, slot.tier);
      if (first) this.filled[i] = filled;
      if (filled && !this.filled[i]) {
        this.popped[i] = this.carried === i ? 9 : 0;
        if (this.carried !== i) this.burst({ kind: "sparkle", at: new Vector3(SLOTS[i]!.x, seat, SLOTS[i]!.z), power: 0.6 });
      }
      this.filled[i] = filled;
      this.popped[i] = Math.min(9, this.popped[i]! + dt);
      slot.squash = 0;

      const mine = this.carried === i && !this.risky;
      const half = PRESENT[slot.tier][1] / 2;
      if (mine && phase === "slipped") return this.slip(slot, i, seat);
      if (mine && phase === "dropping" && (state.holding || slot.held > 0.5)) {
        slot.held = 1;
        slot.shown = true;
        slot.scale = 1;
        if (progress < 0.1) {
          slot.at.copy(this.hold);
          this.from.copy(this.hold);
          this.fromTurn.copy(slot.turn);
        } else this.tumble(progress, slot.at, slot.turn, half);
        return;
      }
      if (mine && phase === "unwrapping") return this.present(slot);
      if (mine && phase === "snatched") {
        const down = smooth(0.3, 0.62, progress);
        slot.held = 0;
        slot.at.set(mix(this.from.x, SLOTS[i]!.x, down), mix(this.from.y, -1.2, down * down), mix(this.from.z, SLOTS[i]!.z, down));
        slot.turn.copy(REST_TURN[i]!).multiply(q.setFromAxisAngle(v.set(0, 0, 1), Math.sin(this.time * 22) * 0.12 * (1 - down)));
        slot.scale = 1;
        slot.shown = down < 0.99;
        return;
      }
      if (mine && this.carry === "present") {
        const caught = phase === "grabbing" ? smooth(0.2, 0.45, progress) : first ? 1 : ease(slot.held, 1, 20, dt);
        slot.held = Math.max(first ? 0 : slot.held, caught);
        slot.at.set(SLOTS[i]!.x, seat, SLOTS[i]!.z).lerp(this.hold, slot.held);
        // Rides level under his hat, then leans with him once he hugs it.
        q.copy(santa.lean).multiply(this.fromTurn.setFromAxisAngle(UP, FACING));
        slot.turn.copy(REST_TURN[i]!).slerp(q, slot.held);
        slot.scale = 1;
        slot.squash = phase === "grabbing" ? 0.1 * Math.sin(clamp((progress - 0.1) / 0.5) * Math.PI) : 0;
        slot.shown = true;
        return;
      }

      const pop = this.popped[i]!;
      slot.held = 0;
      const wanted = filled ? 1 : 0;
      slot.scale = first ? wanted : filled ? Math.max(0.01, pop < 0.6 ? easeOutBack(pop / 0.55, 2.4) : 1) : ease(slot.scale, 0, 12, dt);
      const near = phase === "aiming" && filled
        ? 1 - smooth(0.35, 0.8, Math.hypot(state.landingX - SLOTS[i]!.x, state.landingZ - SLOTS[i]!.z))
        : 0;
      // The one he would land on can hardly sit still.
      const hop = Math.abs(Math.sin(this.time * 8)) * 0.13 * near;
      slot.at.set(SLOTS[i]!.x, seat + hop + (filled && pop < 0.6 ? Math.sin(clamp(pop / 0.6) * Math.PI) * 0.8 : 0), SLOTS[i]!.z);
      slot.squash = Math.sin(this.time * 16) * 0.05 * near;
      slot.turn.copy(REST_TURN[i]!);
      slot.shown = slot.scale > 0.03;
    });
  }

  /** Out of his arms, off the heap, and home in a couple of bounces. */
  private slip(slot: SlotView, i: number, seat: number) {
    const { progress: p, from } = this;
    const home = SLOTS[i]!;
    const far = Math.hypot(from.x - home.x, from.z - home.z);
    const floor = Math.max(seat, pileHeight(from.x, from.z) + 0.3);
    slot.held = 0;
    slot.scale = 1;
    slot.shown = true;
    if (p < 0.32) {
      const u = p / 0.32;
      slot.at.set(from.x, mix(from.y, floor, u * u), from.z);
    } else {
      const u = (p - 0.32) / 0.56;
      const along = clamp(u);
      const hops = far > 1.5 ? 2 : 1;
      const arc = Math.abs(Math.sin(along * Math.PI * hops)) * (0.7 + far * 0.16) * (1 - along * 0.6);
      slot.at.set(mix(from.x, home.x, along), mix(floor, seat, along) + arc, mix(from.z, home.z, along));
      slot.squash = 0.22 * Math.exp(-Math.max(0, u - 1) * 40) * (u > 1 ? 1 : 0);
      if (!this.landed) {
        this.landed = true;
        this.shake = 0.3;
        this.burst({ kind: "snow", at: slot.at.clone(), power: 0.8 });
      }
    }
    const rolls = Math.PI * 2 * (far > 1.5 ? 2 : 1);
    v.set(home.z - from.z, 0, from.x - home.x);
    if (v.lengthSq() < 0.04) v.set(0.3, 0, 1);
    slot.turn.copy(REST_TURN[i]!).premultiply(q.setFromAxisAngle(v.normalize(), rolls * smooth(0.04, 0.88, p)));
  }

  /** Leaps from the snow into the spotlight, shivers, and bursts. */
  private present(box: { at: Vector3; turn: Quaternion; shown?: boolean | number; scale?: number }) {
    const r = this.reveal;
    const up = smooth(0, 0.24, r);
    this.spotlight(box.at);
    const spot = box.at.clone();
    box.at.lerpVectors(this.from, spot, up);
    box.at.y += Math.sin(up * Math.PI) * 1.1;
    const shiver = smooth(0.2, 0.36, r);
    box.turn.setFromAxisAngle(UP, FACING + (1 - up) * Math.PI * 2);
    box.turn.multiply(q.setFromAxisAngle(v.set(0, 0, 1), Math.sin(this.time * 38) * 0.1 * shiver));
    if ("squash" in box) {
      const slot = box as SlotView;
      slot.held = 1;
      slot.squash = Math.sin(this.time * 31) * 0.06 * shiver;
      slot.scale = mix(1, 1.35, up) * (1 + 0.2 * shiver);
      slot.shown = r < 0.38;
    }
  }

  private movePrizes(dt: number) {
    const { state, phase, toy, jackpot } = this;
    if (state.prize) toy.prize = state.prize;
    const showing = phase === "unwrapping" || (phase === "deciding" && toy.prize !== null);
    // Opening takes a little over two seconds, however short the phase is.
    if (showing) this.reveal = phase === "deciding" && this.since === 0 && toy.scale < 0.01 && !toy.opened && this.reveal === 0
      ? 0.38
      : Math.min(1, this.reveal + dt / 2.3);
    else this.reveal = 0;

    if (showing && this.reveal >= 0.38) {
      const born = clamp((this.reveal - 0.38) / 0.3);
      this.spotlight(toy.at);
      if (!toy.opened) {
        toy.opened = true;
        this.shake = 0.4;
        const tier = this.risky ? 4 : (this.slots[this.carried]?.tier ?? 2);
        this.burst({ kind: "paper", at: toy.at.clone(), power: 1, tier });
        this.burst({ kind: "confetti", at: toy.at.clone(), power: 1 });
      }
      toy.at.y += 0.35 + Math.sin(this.time * 1.7) * 0.1;
      toy.scale = toy.prize ? Math.max(0, easeOutBack(born, 2.4)) : 0;
    } else if (toy.scale > 0.01) {
      // Swallowed by the glowing box, or off to the player's pocket.
      const goal = this.risky ? v.copy(jackpot.at) : v.set(0, GROUND - 2, 11);
      toy.at.lerp(goal, 1 - Math.exp(-6 * dt));
      toy.scale = ease(toy.scale, 0, this.risky ? 5 : 7, dt);
    } else toy.scale = 0;

    const opened = this.risky && phase === "unwrapping" && this.reveal > 0.38;
    const offered = phase === "deciding" || phase === "risking" || (this.risky && phase !== "coal" && phase !== "slipped");
    jackpot.shown = ease(jackpot.shown, offered && !opened ? 1 : 0, offered ? 5 : 9, dt);
    jackpot.excite = ease(jackpot.excite, phase === "risking" ? 1 : phase === "deciding" ? 0.55 : 0.3, 4, dt);
    jackpot.open = ease(jackpot.open, phase === "deciding" ? 0.4 + 0.3 * Math.sin(this.time * 3) : 0, 6, dt);
    if (phase === "deciding" || phase === "risking" || phase === "plunging") this.boxAt.set(state.jackpotX, 0, state.jackpotZ);
    const bounce = Math.abs(Math.sin(this.time * 5.2)) * 0.16 * jackpot.excite;
    const boxed = this.carry === "jackpot";
    const caught = phase === "grabbing" ? smooth(0.2, 0.45, this.progress) : ease(jackpot.held, 1, 20, dt);
    jackpot.held = boxed ? Math.max(jackpot.held, caught) : ease(jackpot.held, 0, 8, dt);
    if (this.risky && phase === "dropping" && state.holding && this.progress > 0.1) this.tumble(this.progress, jackpot.at, jackpot.turn, JACKPOT.h / 2);
    else if (this.risky && phase === "unwrapping" && !opened) this.present(jackpot);
    else if (!opened) {
      const rise = easeOutBack(jackpot.shown, 1.1);
      jackpot.at.set(this.boxAt.x, mix(-1.6, this.boxY(), rise) + bounce, this.boxAt.z).lerp(this.hold, jackpot.held);
      jackpot.turn.setFromAxisAngle(UP, FACING + Math.sin(this.time * 2.3) * 0.2 * (1 - jackpot.held));
      if (this.risky && phase === "dropping") {
        this.from.copy(jackpot.at);
        this.fromTurn.copy(jackpot.turn);
      }
    }

    if (phase === "coal") {
      if (this.since < 0.05) toy.opened = false;
      if (this.since > 0.16 && !toy.opened) {
        toy.opened = true;
        this.soot = 1;
        this.shake = 0.6;
        this.squash.v -= 5;
        const { at } = this.santa;
        this.burst({ kind: "coal", at: at.clone().add(v.set(0, 3.2, 0.4)), power: 1 });
        this.burst({ kind: "soot", at: at.clone().add(v.set(0, 2, 1)), power: 1 });
      }
    } else this.soot = ease(this.soot, 0, 1.4, dt);
  }

  /** An arm out of the heap itself: up, over, and under again with the loot. Then it waves. */
  private moveThief() {
    const { phase, progress: p, thief, from } = this;
    thief.shown = phase === "snatched" && this.carried >= 0;
    if (!thief.shown) return;
    const slot = this.slots[this.carried]!;
    const { x, z } = SLOTS[this.carried]!;
    thief.side = from.x > 0 ? -1 : 1;
    thief.base.set(x + thief.side * 0.8, mound(x, z) - 0.2, z + 0.4);
    thief.grab = smooth(0.18, 0.28, p) * (1 - smooth(0.62, 0.66, p));
    if (p < 0.64) {
      thief.wave = 0;
      thief.hand.copy(thief.base).setY(thief.base.y - 1);
      v.set(slot.at.x, slot.at.y + PRESENT[slot.tier][1] / 2 + 0.55 + 0.4 * (1 - thief.grab), slot.at.z);
      thief.hand.lerp(v, smooth(0, 0.18, p));
    } else {
      thief.wave = smooth(0.66, 0.76, p) * (1 - smooth(0.93, 1, p));
      thief.hand.copy(thief.base);
      thief.hand.x += Math.sin(this.time * 15) * 0.4 * thief.wave;
      thief.hand.y += -1.4 + 3.4 * thief.wave;
    }
  }

  private moveElf(dt: number) {
    const { state, elf, santa, layout } = this;
    const { visible, windup, dir } = state.elf;
    const live = visible && windup > 0 && (this.phase === "aiming" || this.phase === "attract");
    // He comes out to wind up, and keeps his side until the shove is over.
    if (live && elf.shown < 0.04 && elf.shove === 0) {
      elf.dir = dir;
      elf.hit = false;
      elf.side = state.trolleyX > 0 ? -1 : 1;
    }
    if (live && elf.dir === dir && windup > 0.985 && !elf.hit) {
      elf.hit = true;
      elf.shove = 1;
    }
    if (elf.shove > 0) {
      const was = elf.shove;
      elf.shove = Math.max(0, elf.shove - dt / 0.6);
      if (was > 0.84 && elf.shove <= 0.84) {
        this.squash.v += 4;
        this.shake = 0.35;
        this.dizzy = clamp(this.dizzy + 0.2);
        const [x, z] = WAY[elf.dir];
        this.burst({ kind: "pow", at: santa.at.clone().add(v.set(-x * 1.3, 0.3, -z * 1.3 + 0.2)), power: 1 });
      }
    }
    const out = (live && elf.dir === dir) || elf.shove > 0.12;
    elf.shown = ease(elf.shown, out ? 1 : 0, out ? 9 : 7, dt);
    if (elf.shown < 0.01) elf.shown = 0;
    elf.windup = ease(elf.windup, live && !elf.hit ? clamp(windup) : 0, 18, dt);

    // He pushes from behind his own shove. In front, he hangs low so Santa's face stays clear.
    const [x, z] = WAY[elf.dir];
    const gap = (x ? 2.75 : 2.3) * layout.size + 0.4 * elf.windup;
    v.set(santa.at.x - x * gap, santa.at.y + (z < 0 ? -1.5 : z > 0 ? -0.2 : 0.35), santa.at.z - z * gap);
    if (z) v.x += elf.side * (z > 0 ? 2.8 : 1.3);
    // A little in front of Santa, where he can be seen coming.
    else v.z += 0.75;
    const edgeX = INNER_X - 0.85;
    const edgeZ = INNER_Z - 0.6;
    // No room beside him by the glass, so the elf swings in from higher up.
    v.y += Math.max(0, Math.abs(v.x) - edgeX) * 1.1 + Math.max(0, Math.abs(v.z) - edgeZ) * (z < 0 ? -0.5 : 0.2);
    v.x = clamp(v.x, -edgeX, edgeX);
    v.z = clamp(v.z, -edgeZ, edgeZ);
    v.y = clamp(v.y, 2.6, layout.railY - 1.6);
    if (elf.shown < 0.06) elf.at.copy(v);
    else elf.at.lerp(v, 1 - Math.exp(-6 * dt));
  }

  /** Handy for the demo's pendulum and the tests. */
  static readonly ROPE = ROPE;
}
