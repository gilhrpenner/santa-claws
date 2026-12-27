import { SLOTS, type SceneState } from "../../shared/contract";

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
