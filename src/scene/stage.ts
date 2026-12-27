import { BODY_SIZE, MODEL, REACH, MAX_X, MAX_Z, proneYaw } from "../../shared/contact";
import { Quaternion, Vector3 } from "three";
import {
  CHUTE,
  SLOTS,
  type Direction,
  type Knock,
  type Phase,
  type Prize,
  type SceneState,
  type Tier,
} from "../../shared/contract";
import { LIFT_MS, OPEN_MS, PHASE_MS, UNWRAP_MOTION_MS, UPGRADE_MS, unwrapMotion } from "../../shared/timing";
import { Sling } from "./contact";
import { BED_Y, GUARD, INNER_X, INNER_Z, CENTRE, type Pile } from "../../shared/heap";
import { pileFor } from "../../shared/pile";
import { GLASS, ROPE, swingStep } from "../../shared/swing";
import { bounceOut, clamp, ease, easeOutBack, mix, smooth, Spring } from "./kit/motion";
import { dealPartners } from "../partners";
import { Rain, type Hit } from "./rain";

export { GUARD, INNER_X, INNER_Z } from "../../shared/heap";

/** The snow the machine stands on. */
export const GROUND = -4.2;
/** The hole the prizes fall down, and the clear guard that keeps the pile out of it. */
export const PIT = { x0: -4.15, x1: -1.05, z0: 1.05, z1: 4.05 } as const;

/** Where a dropped present ends up: in the snow outside the prize door. */
export const DOORSTEP = { x: CHUTE.x, z: 8.3 } as const;

/** Model metres to cabinet units, before responsive scaling. The origin is the back harness. */
export { MODEL, REACH } from "../../shared/contact";
export const HARNESS = 1.08;
export const HIP = (0.82 - HARNESS) * MODEL;
// Keep the suspension length independent of Santa's size.
const HANG = 4.46;
/** He looks towards the camera, which stands a little to the left. */
export const FACING = -0.17;

const inPit = (x: number, z: number) => x < GUARD.x && z > GUARD.z;

export type Layout = {
  /** 0 is a wide window, 1 a tall phone, where the machine grows upwards to use the room. */
  tall: number;
  railY: number;
  /** Height of his chest while hanging upright. */
  hangY: number;
  size: number;
};

export const layoutFor = (tall: number): Layout => {
  const size = BODY_SIZE;
  const railY = mix(13.15, 14.85, tall);
  return { tall, railY, size, hangY: railY - HANG };
};

export const WAY: Record<Direction, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  forward: [0, -1],
  back: [0, 1],
};

export type SlotView = {
  tier: Tier;
  /** Center of the capsule, so it can tumble. */
  at: Vector3;
  turn: Quaternion;
  scale: number;
  squash: number;
  held: number;
  shown: boolean;
};

export type Burst =
  | { kind: "snow" | "steam" | "confetti" | "pow" | "sparkle"; at: Vector3; power: number }
  | { kind: "paper"; at: Vector3; power: number; tier: Tier | 4 };

/** Phases that can still be about the glowing box once it has been offered. */
const RISK_FOLLOWERS: readonly Phase[] = [
  "plunging", "grabbing", "lifting", "carrying", "dropping", "unwrapping", "slipped", "coal",
];
const AIMING: readonly Phase[] = ["attract", "aiming", "risking", "plunging", "grabbing"];
const HOLDING: readonly Phase[] = ["grabbing", "lifting", "carrying", "dropping"];

/** How far into the reveal the wrapping bursts. The page names the prize at the same moment. */
const POP = OPEN_MS / UNWRAP_MOTION_MS;

/** Seconds a replacement takes to drop in. */
const REFILL = 1.15;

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
  pile: Pile = pileFor();
  /** The partner on every ball of the filling, presents first. */
  partners = dealPartners();
  /** The slot the jackpot ball came from. Outlives the turn, so it fades out unchanged. */
  jackpotSlot = CENTRE;
  state!: SceneState;
  time = 0;
  dt = 0;
  /** Seconds in the current phase. */
  since = 0;
  phase: Phase = "attract";
  progress = 0;
  bursts: Burst[] = [];
  shake = 0;
  /** The filling on its way down, and how each ball has tumbled so far. */
  rain?: Rain;
  readonly rolls: Quaternion[] = [];
  /** Balls that knocked into something this frame. */
  hits: readonly Hit[] = [];
  /** Off while the picture is still hidden, so nobody misses the first ball. */
  curtain = false;
  calm = false;

  santa = {
    at: new Vector3(0, 5, 0),
    v: new Vector3(),
    /** Follows the cable. */
    lean: new Quaternion(),
    /** The harness pitches a quarter turn into the flying position. */
    body: new Quaternion(),
    /** 0 hanging upright, 1 prone. */
    flight: 0,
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
  risky = false;
  carry: "nothing" | "present" | "jackpot" = "nothing";
  /** Center of the grip in cabinet coordinates. */
  hold = new Vector3();
  /** Grip correction in model coordinates for uneven landings and edge grabs. */
  reachOffset = new Vector3();
  /** Radius of the capsule in model metres. */
  radius = 0;
  slots: SlotView[] = SLOTS.map((slot, i) => ({
    tier: slot.tier,
    at: new Vector3().copy(this.pile.seats[i]!),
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
  private swayX = { swing: 0, turn: 0 };
  private swayZ = { swing: 0, turn: 0 };
  private knocks = 0;
  /** A bounce at one of the sides, for this frame only. */
  knock?: Knock;
  private squash = new Spring(0, 190, 11);
  private carried = -1;
  private filled: boolean[] = [];
  private popped: number[] = SLOTS.map(() => 9);
  private dropFrom = 0;
  private pitch = 0;
  readonly contact = new Sling(this.pile);
  private tip = new Spring(0, 740, 42);
  private landY = 4;
  private from = new Vector3();
  private fromTurn = new Quaternion();
  private lastCharge = 0;
  private landed = false;
  private swingPeak = 0;
  private lastSwing = 0;
  private boxAt = new Vector3();
  private freed = false;
  private seed?: number;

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
    if (state.jackpotSlot != null) this.jackpotSlot = state.jackpotSlot;
    const changed = first || state.phase !== this.phase;
    const before = this.phase;
    const wasRisky = this.risky;
    this.progress = clamp(state.progress);
    if (changed) {
      this.phase = state.phase;
      this.since = 0;
      this.enter(before, first);
    } else this.since += dt;

    // The jackpot temporarily hides all regular prizes. Restoring the same pile
    // must not look like a simultaneous restock of every slot.
    if (wasRisky && !this.risky) {
      this.filled = state.slots.map(slot => slot.filled);
      this.popped.fill(9);
    }
    this.fill(state, first);
    this.effort(dt);
    this.moveSanta(dt, first, changed);
    this.pour(dt);
    this.moveSlots(dt, first);
    this.movePrizes(dt);
    // Show the last few millimetres of lost purchase before the free fall.
    if (state.slipAt && state.holding && (this.phase === "lifting" || this.phase === "carrying")) {
      const elapsed = LIFT_MS + (this.phase === "lifting" ? 0 : PHASE_MS.lifting)
        + this.progress * PHASE_MS[this.phase];
      const loose = smooth(state.slipAt - 240, state.slipAt, elapsed);
      const ball = this.risky ? this.jackpot : this.slots[this.carried];
      if (ball) ball.at.y -= loose * this.radius * MODEL * this.layout.size * 0.44;
      this.grip *= 1 - 0.35 * loose;
    }
    this.moveThief();
    this.moveElf(dt);
    this.shake = ease(this.shake, 0, 6, dt);

    const { phase } = this;
    // Back for the whole machine while a present comes out of it, in for everything else.
    const whole = phase === "attract" || phase === "dropping" || (phase === "unwrapping" && this.reveal < 0.12);
    this.focus = first ? Number(!whole) : ease(this.focus, whole ? 0 : 1, phase === "attract" ? 1.6 : 3, dt);
    // Track the descent, linger on the hands as the cable takes the weight,
    // then pull back before the trolley crosses to the chute.
    const intimate = phase === "plunging" ? smooth(0.12, 0.8, this.progress)
      : phase === "grabbing" ? 1 : phase === "lifting" ? 1 - smooth(0.23, 0.85, this.progress) : 0;
    this.close = ease(this.close, intimate, 8, dt);
  }

  /** A new filling rains in while nobody is playing. Mid-game it simply lies there. */
  private fill({ pile: seed, phase }: SceneState, first: boolean) {
    if (seed !== this.seed) {
      this.seed = seed;
      this.partners = dealPartners(seed);
    }
    const pile = pileFor(seed);
    if (pile !== this.pile || (first && seed !== undefined)) {
      this.pile = pile;
      this.contact.fill(pile);
      this.slots.forEach(({ at }, i) => at.copy(pile.seats[i]!));
      this.rain = undefined;
      if (phase === "attract" && !this.calm && seed !== undefined) {
        this.rain = new Rain(pile, this.layout.railY + 0.4, seed);
        this.rolls.length = 0;
        for (const _ of pile.spheres) this.rolls.push(new Quaternion());
      }
    }
  }

  private pour(dt: number) {
    const { rain, santa, rolls, phase } = this;
    this.hits = [];
    if (!rain || this.curtain) return;
    // The game does not wait for the last ball to roll home.
    const hurry = phase === "attract" ? 1 : 2.2;
    rain.step(dt * hurry, santa.at);
    if (phase !== "attract" && phase !== "aiming" && phase !== "risking") rain.finish();
    this.hits = rain.hits;
    rain.drops.forEach(({ spin, calm, state }, i) => {
      const turn = rolls[i]!;
      if (state === "home") return void turn.identity();
      v.set(spin.x, spin.y, spin.z);
      const speed = v.length();
      if (speed > 0.01) turn.premultiply(q.setFromAxisAngle(v.divideScalar(speed), speed * dt * hurry));
      if (calm > 0) turn.slerp(q.identity(), 1 - Math.exp(-14 * calm * dt * hurry));
    });
    for (const { power, on, x, y, z } of rain.hits) {
      if (on === "santa") {
        this.squash.v -= power * 5;
        santa.v.x += clamp(santa.at.x - x, -1, 1) * power;
      } else if (on === "velvet" && power > 0.55)
        this.burst({ kind: "snow", at: new Vector3(x, y - 0.5, z), power: power * 0.3 });
      this.shake = Math.max(this.shake, power * 0.07);
    }
    if (rain.done) this.rain = undefined;
  }

  private enter(before: Phase, first: boolean) {
    const { phase, state } = this;
    // After the glowing box appears, a plunge with no slot is a plunge at the box.
    if (phase === "risking") this.risky = true;
    else if (!RISK_FOLLOWERS.includes(phase) || state.targetSlot !== null) this.risky = false;
    if (phase !== "grabbing" || before !== "plunging") this.landed = false;
    this.dropFrom = first ? 0 : this.drop;
    // In a race he aims again straight away. The ball is out in the snow, not back in the pile.
    if (before === "dropping" && phase === "aiming" && this.carried >= 0) this.slots[this.carried]!.scale = 0;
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
    // The tilt starts once per game, independent of how many attempts the player takes.
    const flying = phase !== "attract";
    this.pitch = first ? Number(flying) : clamp(this.pitch + (flying ? 1 : -1) * dt / 0.46);
    santa.flight = smooth(0, 1, this.pitch);
    const target = state.targetSlot === null ? undefined : this.pile.seats[state.targetSlot];
    // Close empty hands into a loose fist on a miss.
    const radius = this.risky && state.jackpotContact !== false ? this.jackpotRadius : target?.r;
    this.radius = radius === undefined ? 0.065 : radius / (MODEL * size);
    if (phase === "plunging") {
      // The winch takes up the slack, then pays out and brakes just above the heap.
      this.drop = p < 0.12 ? -0.035 * Math.sin((p / 0.12) * Math.PI) : smooth(0.12, 1, p);
      this.grip = 0;
    } else if (phase === "grabbing") {
      this.drop = 1;
      this.grip = smooth(0.1, 0.62, p);
    } else if (phase === "lifting") {
      this.drop = 1 - smooth(0.04, 0.98, p);
      this.grip = state.holding ? 1 : 1 - smooth(0.15, 0.65, p);
    } else if (phase === "slipped" || phase === "snatched") {
      const go = phase === "slipped" ? smooth(0.2, 1, p) : smooth(0.55, 1, p);
      this.drop = this.dropFrom * (1 - go);
      this.grip = ease(this.grip, 0, 14, dt);
    } else if (phase === "dropping") {
      this.drop = ease(this.drop, 0, 8, dt);
      this.grip = 1 - smooth(0, 0.16, p);
    } else {
      this.drop = first ? 0 : ease(this.drop, 0, 5, dt);
      this.grip = phase === "carrying" ? 1 : ease(this.grip, 0, 8, dt);
    }

    // While the game aims, its landing point is the truth. Afterwards he swings on his own.
    const trolley = this.lastTrolley;
    if (AIMING.includes(phase)) {
      // Keep his momentum, so he swings on where the game's own pendulum stops.
      const swing = (sway: typeof this.swayX, now: number) => {
        if (dt > 0 && !first) sway.turn = clamp((now - sway.swing) / dt, -4, 4);
        sway.swing = now;
      };
      swing(this.swayX, (state.landingX - state.trolleyX) / ROPE);
      swing(this.swayZ, (state.landingZ - state.trolleyZ) / ROPE);
    } else if (dt > 0) {
      const jump = first || changed;
      const vx = jump ? 0 : clamp((state.trolleyX - trolley.x) / dt, -12, 12);
      const vz = jump ? 0 : clamp((state.trolleyZ - trolley.z) / dt, -12, 12);
      swingStep(this.swayX, state.trolleyX, vx, jump ? vx : trolley.vx, GLASS.x, dt);
      swingStep(this.swayZ, state.trolleyZ, vz, jump ? vz : trolley.vz, GLASS.z, dt);
      trolley.vx = vx;
      trolley.vz = vz;
    }
    trolley.x = state.trolleyX;
    trolley.z = state.trolleyZ;

    const wantX = state.trolleyX + this.swayX.swing * ROPE;
    const wantZ = state.trolleyZ + this.swayZ.swing * ROPE;
    if (phase === "deciding" || phase === "risking" || phase === "plunging") this.boxAt.set(state.jackpotX, 0, state.jackpotZ);
    const dock = this.risky && state.jackpotContact !== false && Math.hypot(wantX - this.boxAt.x, wantZ - this.boxAt.z) < 1.2 ? this.boxAt : target;
    // Descend on the actual swing. The hands spread around a contacted
    // shell before closing, without pulling it off its seat.
    const settle = dock ? smooth(0.4, 1, this.drop) : 0;
    const x = clamp(wantX, -MAX_X, MAX_X);
    const z = clamp(wantZ, -MAX_Z, MAX_Z);
    const restY = hangY + 0.74 * santa.flight;
    const rope = railY - restY;
    const off = Math.min(rope * 0.86, Math.hypot(x - state.trolleyX, z - state.trolleyZ));
    // The winch pays out a little as he swings, so his face never disappears behind the sign.
    const hung = restY + (rope - Math.sqrt(rope * rope - off * off)) * 0.46;
    if (phase === "plunging" || phase === "grabbing" || first) this.landY = this.landing(x, z);
    const y = mix(hung, this.landY, this.drop);

    // When the story jumps, glide there instead of blinking across the machine.
    v.set(x, y, z);
    if (!first && (changed || v.distanceTo(this.lastRaw) > 1.4)) this.slide.copy(santa.at).sub(v);
    this.lastRaw.copy(v);
    this.slide.multiplyScalar(Math.exp(-7 * dt) * (1 - settle));
    santa.at.copy(v).add(this.slide);
    santa.at.x = clamp(santa.at.x, -MAX_X, MAX_X);
    santa.at.z = clamp(santa.at.z, -MAX_Z, MAX_Z);

    const overX = wantX - x;
    const overZ = wantZ - z;
    const hard = clamp(Math.hypot(overX, overZ) * 0.9) * (1 - clamp(this.drop));
    santa.press = ease(santa.press, hard, 14, dt);
    if (hard > 0.02) {
      const len = Math.hypot(overX, overZ);
      santa.pressX = overX / len;
      santa.pressZ = overZ / len;
    }
    this.bounce(first);

    v.set(state.trolleyX - santa.at.x, railY - santa.at.y, state.trolleyZ - santa.at.z).normalize();
    // Bank into the arc, then level the hands before the cable goes slack.
    santa.lean.identity().slerp(q.setFromUnitVectors(UP, v), (1 - clamp(this.drop)) * 0.63);
    const yaw = mix(FACING, proneYaw(x, z), santa.flight);
    const scale = MODEL * size;
    const touching = this.drop > 0.32 && !this.risky &&
      (phase === "plunging" || phase === "grabbing" || phase === "lifting" || phase === "snatched");
    if (touching) this.contact.solve(santa.at.x, santa.at.y, santa.at.z, yaw, scale, state);
    this.contact.settle(touching, dt);
    const tilt = this.tip.step(touching ? this.contact.pitch : 0, dt);
    // Establish the hand centre before the body pivots so both palms stay
    // on the same capsule as the harness rocks above it.
    santa.body.copy(santa.lean).multiply(q.setFromAxisAngle(UP, yaw))
      .multiply(q.setFromAxisAngle(RIGHT, santa.flight * Math.PI / 2));
    this.hold.set(0, 0, REACH * scale).applyQuaternion(santa.body).add(santa.at);
    if (dock && settle > 0) {
      const close = mix(0.65, 1, this.grip) * settle;
      this.hold.x = mix(this.hold.x + (wantX - x) * settle, dock.x, close);
      this.hold.z = mix(this.hold.z + (wantZ - z) * settle, dock.z, close);
    }
    if (touching) santa.at.y += this.contact.rise;
    santa.body.multiply(q.setFromAxisAngle(RIGHT, -tilt));
    this.reachOffset.copy(this.hold).sub(santa.at)
      .applyQuaternion(q.copy(santa.body).invert()).divideScalar(scale);
    this.reachOffset.z -= REACH;

    if (this.drop > 0.985 && !this.landed && (phase === "plunging" || phase === "grabbing")) {
      this.landed = true;
      this.squash.v -= 8;
      this.shake = 0.22;
      this.burst({ kind: "snow", at: v.set(santa.at.x, this.hold.y - 0.4, santa.at.z).clone(), power: 0.35 });
    }

    // Two glints where the mittens take the weight. A miss gets only the
    // landing puff, and joining a flight in progress never replays the cue.
    if (changed && !first && phase === "lifting" && state.holding && radius !== undefined) {
      this.squash.v += 3;
      for (const side of [-1, 1]) {
        const at = new Vector3(side * radius, 0, 0).applyQuaternion(santa.body).add(this.hold);
        this.burst({ kind: "sparkle", at, power: 0.55 });
      }
    }

    if (dt > 0) {
      const speed = v.copy(santa.at).sub(this.last).divideScalar(dt).clampLength(0, 40);
      if (first) speed.set(0, 0, 0);
      const k = 1 - Math.exp(-18 * dt);
      santa.v.lerp(speed, k);
      santa.squash = clamp(this.squash.step(clamp(-santa.v.y * 0.012, -0.12, 0.2), dt), -0.3, 0.3);
    }
    this.last.copy(santa.at);
  }

  /**
   * He squashes against the glass, knocks the frost off it and sees a few stars. When the trolley
   * runs into the end of its rail, the whole gantry jolts.
   */
  private bounce(first: boolean) {
    const { santa, state: { knock } } = this;
    const count = knock?.count ?? 0;
    this.knock = !first && knock && count > this.knocks ? knock : undefined;
    this.knocks = count;
    if (!this.knock) return;
    const { x, z, speed, on } = this.knock;
    if (on === "rail") {
      const power = clamp(speed / 26);
      this.shake = Math.max(this.shake, 0.15 + 0.5 * power);
      this.dizzy = clamp(this.dizzy + 0.3 * power);
      const { trolleyX, trolleyZ } = this.state;
      const at = new Vector3(trolleyX + x * 0.5, this.layout.railY - 0.35, trolleyZ + z * 0.5);
      return this.burst({ kind: "sparkle", at, power: 0.4 + 0.9 * power });
    }
    const power = clamp(speed / 10);
    santa.press = Math.max(santa.press, 0.35 + 0.65 * power);
    santa.pressX = x;
    santa.pressZ = z;
    this.squash.v += 3 + 5 * power;
    this.shake = Math.max(this.shake, 0.1 + 0.4 * power);
    this.dizzy = clamp(this.dizzy + 0.25 * power);
    const at = santa.at.clone().add(v.set(x * 0.95, 0.35, z * 0.95));
    this.burst({ kind: "snow", at, power: 0.4 + 0.9 * power });
    if (power > 0.4) this.burst({ kind: "pow", at: at.clone(), power });
  }

  /** Put the center of the open claw at the equator of the stationary capsule. */
  private landing(x: number, z: number) {
    const { state, layout, pile } = this;
    const i = state.targetSlot;
    let center = this.surface(x, z) + 0.38;
    if (i !== null && this.slots[i] && this.filledIn(i)) center = pile.seats[i]!.y;
    else if (this.risky && Math.hypot(this.boxAt.x - x, this.boxAt.z - z) < 1.2) center = this.boxY();
    return center + REACH * MODEL * layout.size;
  }

  /** Roughly where the top of the heap is. */
  surface(x: number, z: number) {
    return inPit(x, z) ? GUARD.height : BED_Y + 0.25;
  }

  private filledIn(i: number) {
    return this.carried === i || (this.state.slots[i]?.filled ?? false);
  }

  private boxY() {
    return this.surface(this.boxAt.x, this.boxAt.z) + 0.25 + this.jackpotRadius;
  }

  /** The jackpot ball keeps the size it had in the pile. */
  get jackpotRadius() {
    return this.pile.seats[this.jackpotSlot]!.r;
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
      const home = this.pile.seats[i]!;
      const mine = this.carried === i && !this.risky;
      // The slip animation already returns this shell to the pile. The scene
      // hides its stationary copy until the next turn, which is not a refill.
      const filled = (mine && phase === "slipped") || (info?.filled ?? false);
      slot.tier = info?.tier ?? SLOTS[i]!.tier;
      const seat = home.y;
      if (first) this.filled[i] = filled;
      if (filled && !this.filled[i]) {
        this.popped[i] = this.carried === i ? 9 : 0;
        if (this.carried !== i) this.burst({ kind: "sparkle", at: new Vector3().copy(home), power: 0.6 });
      }
      this.filled[i] = filled;
      this.popped[i] = Math.min(9, this.popped[i]! + dt);
      slot.squash = 0;

      const half = home.r;
      if (mine && phase === "slipped") return this.slip(slot, i);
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
        slot.at.set(mix(this.from.x, home.x, down), mix(this.from.y, -1.2, down * down), mix(this.from.z, home.z, down));
        slot.turn.copy(REST_TURN[i]!).multiply(q.setFromAxisAngle(v.set(0, 0, 1), Math.sin(this.time * 22) * 0.12 * (1 - down)));
        slot.scale = 1;
        slot.shown = down < 0.99;
        return;
      }
      if (mine && this.carry === "present") {
        slot.held = phase === "grabbing" ? smooth(0.4, 0.66, progress) : 1;
        slot.at.copy(home).lerp(this.hold, slot.held);
        // The ball leans with the whole suspended assembly.
        q.copy(santa.lean).multiply(this.fromTurn.setFromAxisAngle(UP, FACING));
        slot.turn.copy(REST_TURN[i]!).slerp(q, slot.held);
        slot.scale = 1;
        slot.shown = true;
        return;
      }

      const pop = this.popped[i]!;
      slot.held = 0;
      const drop = this.rain?.drops[i];
      if (drop) {
        slot.at.copy(drop.at);
        slot.turn.copy(this.rolls[i]!).multiply(REST_TURN[i]!);
        slot.scale = 1;
        slot.shown = filled && drop.state !== "waiting" && !this.curtain;
        return;
      }
      const wanted = filled ? 1 : 0;
      slot.scale = first || filled ? wanted : ease(slot.scale, 0, 12, dt);
      // A fresh ball drops in from the top of the machine and bounces into its hollow.
      const high = this.layout.railY + 1 - seat;
      const fall = filled && pop < REFILL ? bounceOut(pop / REFILL) : 1;
      slot.at.set(home.x, seat + high * (1 - fall), home.z);
      const push = this.contact.offsets[i]!;
      slot.at.add(push);
      slot.turn.copy(REST_TURN[i]!);
      if (fall < 1) slot.turn.premultiply(q.setFromAxisAngle(RIGHT, (1 - fall) * 5));
      if (push.lengthSq() > 0) slot.turn.multiply(q.setFromAxisAngle(RIGHT, push.z / half));
      slot.shown = slot.scale > 0.03;
    });
  }

  /** Out of his arms, off the heap, and home in a couple of bounces. */
  private slip(slot: SlotView, i: number) {
    const { progress: p, from } = this;
    const home = this.pile.seats[i]!;
    const seat = home.y;
    const far = Math.hypot(from.x - home.x, from.z - home.z);
    const floor = Math.max(seat, this.surface(from.x, from.z) + 0.3);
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
      slot.shown = r < POP;
    }
  }

  private movePrizes(dt: number) {
    const { state, phase, toy, jackpot } = this;
    if (state.prize) toy.prize = state.prize;
    const showing = phase === "unwrapping" || (phase === "deciding" && toy.prize !== null);
    // The game's clock opens it, so a slow computer sees the toy when the page names it.
    if (phase === "unwrapping") this.reveal = clamp(Math.max(this.reveal, unwrapMotion(this.progress * (this.risky ? UPGRADE_MS : PHASE_MS.unwrapping))));
    else if (showing) this.reveal = clamp(Math.max(POP, this.reveal + (dt * 1000) / UNWRAP_MOTION_MS));
    else this.reveal = 0;

    if (showing && this.reveal > POP) {
      const born = clamp((this.reveal - POP) / 0.3);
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

    const opened = this.risky && phase === "unwrapping" && this.reveal >= POP;
    // Show the failed lift before announcing its result. Stay at the actual
    // release position instead of shrinking back towards the jackpot track.
    if (this.risky && phase === "slipped") {
      const t = this.progress;
      const fall = clamp(t / 0.32);
      const bounce = clamp((t - 0.32) / 0.32);
      const bottom = Math.min(this.from.y, this.surface(this.from.x, this.from.z) + this.jackpotRadius);
      jackpot.at.copy(this.from);
      jackpot.at.y = mix(this.from.y, bottom, fall * fall)
        + 0.34 * Math.sin(Math.PI * bounce) * (1 - bounce);
      jackpot.turn.copy(this.fromTurn).multiply(q.setFromAxisAngle(RIGHT, 0.6 * smooth(0, 0.64, t)));
      jackpot.held = 0;
      jackpot.shown = 1 - smooth(0.75, 1, t);
      jackpot.excite = 0;
      return;
    }
    const offered = phase === "deciding" || phase === "risking" || (this.risky && phase !== "coal");
    jackpot.shown = ease(jackpot.shown, offered && !opened ? 1 : 0, offered ? 5 : 9, dt);
    jackpot.excite = ease(jackpot.excite, phase === "risking" ? 1 : phase === "deciding" ? 0.55 : 0.3, 4, dt);
    jackpot.open = ease(jackpot.open, phase === "deciding" ? 0.4 + 0.3 * Math.sin(this.time * 3) : 0, 6, dt);
    const bounce = Math.abs(Math.sin(this.time * 5.2)) * 0.16 * jackpot.excite * (1 - clamp(this.drop));
    const boxed = this.carry === "jackpot" || (this.risky && phase === "dropping");
    const caught = phase === "grabbing" ? smooth(0.4, 0.66, this.progress) : 1;
    jackpot.held = boxed ? Math.max(jackpot.held, caught) : ease(jackpot.held, 0, 8, dt);
    if (this.risky && phase === "dropping" && this.progress > 0.1) this.tumble(this.progress, jackpot.at, jackpot.turn, this.jackpotRadius);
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
  }

  /** An arm out of the heap itself: up, over, and under again with the loot. Then it waves. */
  private moveThief() {
    const { phase, progress: p, thief, from } = this;
    thief.shown = phase === "snatched" && this.carried >= 0;
    if (!thief.shown) return;
    const slot = this.slots[this.carried]!;
    const { x, z, r } = this.pile.seats[this.carried]!;
    thief.side = from.x > 0 ? -1 : 1;
    thief.base.set(x + thief.side * 0.8, BED_Y - 0.5, z + 0.4);
    thief.grab = smooth(0.18, 0.28, p) * (1 - smooth(0.62, 0.66, p));
    if (p < 0.64) {
      thief.wave = 0;
      thief.hand.copy(thief.base).setY(thief.base.y - 1);
      v.set(slot.at.x, slot.at.y + r + 0.55 + 0.4 * (1 - thief.grab), slot.at.z);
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
    const live = visible && windup > 0 && this.phase === "aiming";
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
}
