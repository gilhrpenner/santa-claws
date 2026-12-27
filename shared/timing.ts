import type { Phase } from "./contract";

export const UNWRAP_MOTION_MS = 2000;
export const CREDIT_HOLD_MS = 1500;

/**
 * How long every animated moment lasts, in milliseconds. Solo, rooms, the server's schedule and
 * the 3D scene all read this one table, so nobody can see a prize before anybody else.
 */
export const PHASE_MS = {
  plunging: 700,
  grabbing: 500,
  lifting: 800,
  carrying: 1200,
  dropping: 1100,
  slipped: 1500,
  snatched: 2300,
  coal: 2800,
  unwrapping: UNWRAP_MOTION_MS + CREDIT_HOLD_MS,
} as const satisfies Partial<Record<Phase, number>>;

/** The capsule releases its card here. The face stays hidden until half way through the flip. */
export const OPEN_MS = 0.38 * UNWRAP_MOTION_MS;
export const FLIP_MS = 0.31 * UNWRAP_MOTION_MS;
export const CARD_FACE_MS = OPEN_MS + CREDIT_HOLD_MS + Math.ceil(0.52 * FLIP_MS);
/** The upgrade has no choice after it, so its unwrap stays up long enough to read. */
export const UPGRADE_MS = 3400 + CREDIT_HOLD_MS;

/** Pause on the full-size sponsor card without slowing the shell or the flip. */
export function unwrapMotion(elapsed: number) {
  return (elapsed - Math.min(CREDIT_HOLD_MS, Math.max(0, elapsed - OPEN_MS))) / UNWRAP_MOTION_MS;
}

/** Moments of a catch, counted from the grab. */
export const LIFT_MS = PHASE_MS.plunging + PHASE_MS.grabbing;
export const CARRY_MS = LIFT_MS + PHASE_MS.lifting;
export const DROP_MS = CARRY_MS + PHASE_MS.carrying;
export const FLIGHT_MS = DROP_MS + PHASE_MS.dropping;

export type Ending = "caught" | "slipped" | "miss";

/** When a flight stops being a catch in progress: at the chute, at the slip, or empty-handed. */
export const endMs = (ending: Ending, slipAt?: number | null) =>
  ending === "caught" ? FLIGHT_MS : ending === "miss" ? CARRY_MS : (slipAt ?? LIFT_MS + 400);

/** Rooms settle up in public here: as the unwrap starts, or once a lost present has landed. */
export const revealMs = (ending: Ending, slipAt?: number | null) =>
  endMs(ending, slipAt) + (ending === "caught" ? 0 : 0.45 * PHASE_MS.slipped);

/** Time to enjoy a room's result before the next pilot is called. */
export const enjoyMs = (ending: Ending) => (ending === "caught" ? OPEN_MS + CREDIT_HOLD_MS + 2300 : 2200);

const share = (n: number) => Math.max(0, Math.min(1, n));

/** What is happening this long after the grab. */
export function flightAt(ms: number, ending: Ending, slipAt?: number | null) {
  const end = endMs(ending, slipAt);
  const carry = share((Math.min(ms, end) - CARRY_MS) / PHASE_MS.carrying);
  const at = (phase: keyof typeof PHASE_MS, from: number) => ({
    phase,
    progress: share((ms - from) / PHASE_MS[phase]),
    carry,
  });
  if (ms >= end) return at(ending === "caught" ? "unwrapping" : "slipped", end);
  if (ms < PHASE_MS.plunging) return at("plunging", 0);
  if (ms < LIFT_MS) return at("grabbing", PHASE_MS.plunging);
  if (ms < CARRY_MS) return at("lifting", LIFT_MS);
  if (ms < DROP_MS) return at("carrying", CARRY_MS);
  return at("dropping", DROP_MS);
}
