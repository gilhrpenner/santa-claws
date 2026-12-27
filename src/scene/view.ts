import type { SceneState } from "../../shared/contract";
import { attractState } from "./idle";
import type { Hit } from "./rain";

/** A share of the window, measured from its top left corner. */
export type Area = { left: number; top: number; right: number; bottom: number };

/** Somebody who shoves the pilot. They follow the pilot in `SceneState.players`, in this order. */
export type Rival = { seat: number; name: string; color: string; force: () => number };

/**
 * What the page tells the one 3D view besides the game's own state. The page writes, the scene
 * reads it every frame. No 3D code here, so any page can import it.
 */
export const view = {
  /** The game being played, or the show Santa puts on by himself. */
  getState: attractState as () => SceneState,
  /** The part of the window that no panel covers. The camera keeps the machine inside it. */
  clear: { left: 0, top: 0, right: 1, bottom: 1 } as Area,
  zoom: 1,
  yaw: 0,
  elevation: 0,
  rivals: [] as readonly Rival[],
  /** Holds the shot through a race, where he dives every couple of seconds. */
  steady: false,
  /** Confetti for a winner. */
  party: false,
};

/** Knocks of falling balls that nobody has heard yet. The scene adds them, the sound takes them. */
export const rattle: Hit[] = [];
export function tellHits(hits: readonly Hit[]) {
  if (rattle.length < 48) rattle.push(...hits);
}

/** How far the 3D view has got: `built` runs from 0 to 1, `ready` means it is on screen. */
export type SceneStatus = { built: number; ready: boolean; failed: boolean };

let status: SceneStatus = { built: 0, ready: false, failed: false };
const listeners = new Set<() => void>();

/** The 3D view is on its way and needs the main thread. Never true in the flat view. */
export const sceneBuilding = () => status.built > 0 && !status.ready && !status.failed;

export const sceneStatus = {
  get: () => status,
  set(next: Partial<SceneStatus>) {
    status = { ...status, ...next };
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
