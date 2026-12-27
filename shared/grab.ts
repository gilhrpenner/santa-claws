import { RAIL_HALF_DEPTH, RAIL_HALF_WIDTH, SLOTS, TICKS_PER_SECOND as HZ } from "./contract";
import { compression, MAX_X, MAX_Z, proneYaw, REACH, SCALE, supportsAt } from "./contact";
import { clamp } from "./geometry";
import { RADIUS, type Pile } from "./heap";
import { DROP_MS, LIFT_MS, PHASE_MS } from "./timing";

/** How hard the jackpot ball is to hold. The same for every ball it can be, so that
 * catching a small one first is no shortcut. Its real size decides whether he touches it. */
const JACKPOT = { radius: 0.97, mass: (0.97 / RADIUS) ** 3 };

const miss = { status: "miss", grip: 0, slipAt: null } as const;

// Smoothstep acceleration of the winch and carriage, in multiples of gravity.
// The lift profile is fixed, so compute each tick's load once for all grabs.
const lift = PHASE_MS.lifting / 1000;
const duration = (DROP_MS - LIFT_MS) / 1000;
const loads = Array.from({ length: duration * HZ }, (_, i) => {
  const t = (i + 1) / HZ;
  const vertical = t < lift ? 1 + 0.65 * (1 - (2 * t) / lift) : 1;
  const sideways = t < lift ? 0 : 0.55 * (1 - (2 * (t - lift)) / (duration - lift));
  return Math.sqrt(vertical ** 2 + sideways ** 2);
});
const peakLoad = Math.max(...loads);

/** The same fixed-step grip test runs in Convex, offline play, and replays.
 * The grip meter reports usable compression, never a probability. */
export function grasp(
  pile: Pile,
  x: number,
  z: number,
  speed: number,
  index: number,
  filled: readonly boolean[],
  jackpot: { x: number; z: number; r: number } | null,
) {
  if (Math.abs(x) > RAIL_HALF_WIDTH || Math.abs(z) > RAIL_HALF_DEPTH) return miss;
  const seat = pile.seats[index]!;
  const ball = jackpot ?? seat;
  const dx = ball.x - x,
    dz = ball.z - z;
  // The closing axis must pass through the shell. A tangent just knocks it aside.
  // Leave room for roundoff when subtracting two cabinet coordinates.
  if (dx * dx + dz * dz >= ball.r * ball.r - 1e-9) return miss;
  const radius = jackpot ? JACKPOT.radius : seat.r;
  const px = clamp(x, -MAX_X, MAX_X),
    pz = clamp(z, -MAX_Z, MAX_Z);
  const yaw = proneYaw(px, pz);
  const { pitch, rise } = jackpot
    ? { pitch: 0, rise: 0 }
    : supportsAt(pile, px, seat.y + REACH * SCALE, pz, yaw, SCALE, filled, index);
  // The hanging body pivots under pressure. His shoulders can compensate part
  // of the shift, but the lifted end has less reach left for closing the claw.
  const side = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const tiltLoss = Math.abs(Math.sin(pitch)) * REACH * SCALE * 0.12;
  const travel = compression(side, forward, radius) - rise * 0.14 - tiltLoss;
  if (travel <= 0) return miss;

  // The ordinary shells are the same size, but more valuable contents are
  // heavier. The jackpot has a fixed load.
  const mass = jackpot ? JACKPOT.mass : 1 + 0.16 * (SLOTS[index]!.tier - 1);
  // Sideways momentum consumes friction that would otherwise hold the load.
  const squeeze = travel * 4.3 * Math.cos(pitch);
  const support = Math.sqrt(Math.max(0, squeeze ** 2 - (mass * speed * 0.16) ** 2)) / mass;
  // Below the initial preload the shell stays on its seat when the cable tightens.
  if (support < 0.15) return miss;
  const grip = clamp(support / 3);
  const held = { status: "caught", grip, slipAt: null } as const;
  if (support >= peakLoad) return held;
  // A brief overload can recover. Once the shell slides past the pads it is gone.
  const dt = 1 / HZ;
  let fall = 0,
    velocity = 0;
  for (let step = 1; step <= loads.length; step++) {
    const load = loads[step - 1]!;
    velocity = Math.max(0, velocity + (load - support) * 9.81 * dt);
    fall += velocity * dt;
    if (fall >= radius * 0.44)
      return { status: "slipped", grip, slipAt: LIFT_MS + Math.round(step * dt * 1000) } as const;
  }
  return held;
}
