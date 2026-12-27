import { clamp, smooth } from "./geometry";
import type { Pile } from "./heap";

export const MODEL = 2.85;
export const REACH = 0.615;
export const BODY_SIZE = 0.94;
export const SCALE = MODEL * BODY_SIZE;
export const MAX_X = 3.84,
  MAX_Z = 2.42;
export const proneYaw = (x: number, z: number) =>
  0.84 + 0.12 * smooth(0, -2, z) - 0.08 * smooth(-1.8, -3.6, x);
// Longitudinal distance from the sling, height and radius, in Santa's model metres.
// The head is forward (+), the hips, knees and kicked-up boots trail behind (-).
const profile = [
  [0.54, 0.01, 0.245],
  [-0.26, 0, 0.26],
  [-0.59, 0.015, 0.18],
  [-0.91, 0.18, 0.14],
] as const;

type Push = { y: number; set(x: number, y: number, z: number): void };
/** The server and the 3D rig solve the same suspension constraints. */
export function supportsAt(
  { spheres, seats }: Pile,
  x: number,
  y: number,
  z: number,
  yaw: number,
  scale: number,
  filled: readonly boolean[],
  target: number | null,
  pushes?: Push[],
) {
  const dx = Math.sin(yaw),
    dz = Math.cos(yaw);
  const tuck = Math.max(smooth(-0.48, -2.08, z), smooth(-1.75, -3.36, x));
  let head = -Infinity,
    tail = -Infinity;
  let headArm = 1,
    tailArm = 1;
  for (const [along, height, radius] of profile) {
    const arm = along * scale;
    const px = x + dx * arm,
      pz = z + dz * arm;
    const py = y + scale * (height + (along < -0.8 ? 0.46 * tuck : 0));
    let depth = -Infinity;
    for (let i = 0; i < spheres.length; i++) {
      if (i < seats.length && (!filled[i] || i === target)) continue;
      const ball = spheres[i]!;
      const rx = ball.x - px,
        rz = ball.z - pz;
      const square = (ball.r + radius * scale) ** 2 - rx * rx - rz * rz;
      if (square <= 0) continue;
      const overlap = ball.y + Math.sqrt(square) - py;
      depth = Math.max(depth, overlap);
      const push = pushes?.[i];
      const give = Math.min(0.16, overlap * 0.28);
      if (push && give > -push.y) push.set(rx * give, -give, rz * give);
    }
    // Convert the vertical clearance at each contact into an angular limit.
    // A small amount of yield lets adjacent balls give beneath his weight.
    const demand = (depth - 0.055) / Math.abs(arm);
    if (arm > 0 && demand > head) {
      head = demand;
      headArm = arm;
    }
    if (arm < 0 && demand > tail) {
      tail = demand;
      tailArm = -arm;
    }
  }
  let slope = 0;
  if (head > 0 || tail > 0) {
    slope =
      head + tail > 0
        ? (head * headArm - tail * tailArm) / (headArm + tailArm)
        : Math.max(0, head) - Math.max(0, tail);
  }
  slope = clamp(slope, -0.42, 0.42);
  const rise = clamp(Math.max((head - slope) * headArm, (tail + slope) * tailArm), 0, 0.56);
  return { pitch: Math.asin(slope), rise };
}

// Opposing mittens meet across the equator. The shoulders can reach beyond
// the relaxed spread when the sling is off centre.
export const GLOVE = { pad: 0.11, open: 0.56, stretch: 0.21 } as const;

/** Travel left to squeeze after both hands have wrapped the shell. The
 * further shoulder must cover the offset as well as the shell and its pad.
 * A fore/aft error also leaves less surface between the cupped palms. */
export function compression(side: number, forward: number, radius: number) {
  const span = (GLOVE.open + GLOVE.stretch - GLOVE.pad) * SCALE;
  const offset = Math.sqrt(side * side + forward * forward);
  const chord = Math.sqrt(Math.max(0, radius * radius - forward * forward));
  return Math.max(0, Math.min(span - radius - offset, chord));
}
