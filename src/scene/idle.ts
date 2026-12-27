import { SLOTS, type Direction, type SceneState } from "../../shared/contract";
import { freshPile } from "../../shared/pile";

/** The machine in front of the player. Every visit gets a fresh filling, a room brings its own. */
export const machine: { pile?: number } = { pile: freshPile() };

/** A quiet machine with nobody playing. No 3D code here, so the start screen can use it. */
export const idleState: SceneState = {
  phase: "attract",
  progress: 0,
  trolleyX: 0,
  trolleyZ: 0,
  swingX: 0,
  swingZ: 0,
  landingX: 0,
  landingZ: 0,
  holding: false,
  grip: 0,
  players: [],
  slots: SLOTS.map(({ tier }) => ({ tier, filled: true })),
  targetSlot: null,
  prize: null,
  elf: { visible: false, windup: 0, dir: "left" },
  jackpotX: 0,
  jackpotZ: 0,
};

const shared = structuredClone(idleState);
const sway = { x: 0, z: 0, vx: 0, vz: 0, at: 0 };

/** Santa swings the way somebody called while he waits. */
export function nudge(dir: Direction, level: number) {
  const push = 0.4 + level;
  if (dir === "left" || dir === "right") sway.vx = dir === "left" ? -push : push;
  else sway.vz = dir === "forward" ? -push : push;
}

/** Santa entertains himself: slow laps of the rails, with a happy swing. */
export function attractState(): SceneState {
  const t = performance.now() / 1000;
  const dt = Math.min(0.05, t - sway.at);
  sway.at = t;
  sway.vx += (-7 * sway.x - 1.1 * sway.vx) * dt;
  sway.vz += (-7 * sway.z - 1.1 * sway.vz) * dt;
  sway.x += sway.vx * dt;
  sway.z += sway.vz * dt;
  shared.pile = machine.pile;
  shared.trolleyX = 1.5 * Math.sin(t * 0.42);
  shared.trolleyZ = 0.7 * Math.sin(t * 0.31);
  shared.swingX = 0.15 * Math.sin(t * 1.9) * (0.6 + 0.4 * Math.sin(t * 0.37)) + sway.x;
  shared.swingZ = sway.z;
  shared.landingX = shared.trolleyX + shared.swingX * 2.6;
  shared.landingZ = shared.trolleyZ + shared.swingZ * 2.6;
  return shared;
}
