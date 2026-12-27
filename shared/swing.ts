import { MAX_X, MAX_Z } from "./contact";

/** Length of the cable: where he would land is the trolley plus his swing times this. */
export const ROPE = 2.6;
/** The panes stop him a little beyond the furthest place his boots can stand. */
export const GLASS = { x: MAX_X + 0.24, z: MAX_Z + 0.24 } as const;

const PULL = 15;
const DRAG = 1.4;
const AIR = 0.17;
const BOUNCE = 0.64;

export type Bob = { swing: number; turn: number };

/**
 * One tick of the pendulum along one axis. Every change in the trolley's speed is felt at the
 * end of the cable, so a stronger shove swings him further. He bounces off the glass, and
 * bearing friction and air bring him back to rest. Returns how hard he hit the glass.
 */
export function swingStep(bob: Bob, trolley: number, speed: number, before: number, glass: number, dt: number) {
  bob.turn +=
    (-PULL * bob.swing - DRAG * bob.turn - AIR * Math.abs(bob.turn) * bob.turn) * dt -
    (speed - before) / ROPE;
  bob.swing += bob.turn * dt;
  const at = trolley + bob.swing * ROPE;
  if (Math.abs(at) <= glass) return 0;
  const side = Math.sign(at);
  bob.swing = (side * glass - trolley) / ROPE;
  const out = (speed + bob.turn * ROPE) * side;
  if (out <= 0) return 0;
  bob.turn = (-side * out * BOUNCE - speed) / ROPE;
  return out;
}
