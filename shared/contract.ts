// Shared shapes for the simulation, voice, game and 3D code. Change with care:
// several builders depend on it.

export type Direction = "left" | "right" | "forward" | "back";
export type Word = Direction | "grab";
export type Control = "voice" | "keys";

/** What a controller (voice, keys, touch, bot) emits. The game adds tick, player and seq. */
export type YellEvent =
  | { kind: "hold"; yell: number; level: number }
  | { kind: "word"; yell: number; word: Word }
  | { kind: "end"; yell: number };

export type Input = YellEvent & {
  tick: number;
  player: number;
  seq: number;
  control: Control;
};

export const TICKS_PER_SECOND = 60;
/** Trolley travel in world units. +x is right, +z is towards the player. */
export const RAIL_HALF_WIDTH = 4.5;
export const RAIL_HALF_DEPTH = 3;
export type Tier = 1 | 2 | 3;
/** Where each grabbable present sits. Gold is in the corners. */
export const SLOTS: readonly { x: number; z: number; tier: Tier }[] = [
  { x: -3.4, z: -2.1, tier: 3 },
  { x: -1.7, z: -2.1, tier: 2 },
  { x: 0, z: -2.1, tier: 1 },
  { x: 1.7, z: -2.1, tier: 2 },
  { x: 3.4, z: -2.1, tier: 3 },
  { x: -3.4, z: 0, tier: 2 },
  { x: -1.7, z: 0, tier: 1 },
  { x: 0, z: 0, tier: 1 },
  { x: 1.7, z: 0, tier: 1 },
  { x: 3.4, z: 0, tier: 2 },
  { x: 0, z: 2.1, tier: 1 },
  { x: 1.7, z: 2.1, tier: 2 },
  { x: 3.4, z: 2.1, tier: 3 },
];
/** The prize chute, front left. Santa starts above the middle. */
export const CHUTE = { x: -2.6, z: 2.1 } as const;

export type ToyShape =
  | "mug" | "hat" | "gadget" | "plush" | "bottle"
  | "shoe" | "tool" | "food" | "vehicle" | "box";

export type Prize = { name: string; cents: number; shape: ToyShape; color: string };

export type Phase =
  | "attract"   // idle, start screen behind glass
  | "aiming"
  | "plunging"
  | "grabbing"  // arms and tuque close
  | "lifting"   // with a present or empty
  | "carrying"  // the trolley travels to the chute, set by trolleyX and trolleyZ
  | "dropping"  // he lets go over the chute
  | "slipped"   // the present falls back
  | "unwrapping"
  | "deciding"  // keep or feed the claw
  | "risking"   // glowing box
  | "coal"
  | "snatched";

/** Everything the 3D scene draws. It never changes this. */
export type SceneState = {
  phase: Phase;
  /** 0 to 1 through the current phase; 0 for open-ended phases. */
  progress: number;
  trolleyX: number;
  trolleyZ: number;
  /** Swing in radians. Positive X hangs to the right, positive Z towards the player. */
  swingX: number;
  swingZ: number;
  /** Where he would land now. */
  landingX: number;
  landingZ: number;
  /** True while a present is in his arms. */
  holding: boolean;
  /** 0 to 1 chance of holding on, for the marker colour. */
  grip: number;
  /** Seat 0 is the pilot. */
  players: { level: number; charge: number; breath: number; push: Direction | null }[];
  slots: { tier: Tier; filled: boolean }[];
  /** Slot being grabbed, if any. */
  targetSlot: number | null;
  /** Known only once unwrapped. */
  prize: Prize | null;
  elf: { visible: boolean; /** 0 to 1 wind-up before a shove. */ windup: number; dir: Direction };
  jackpotX: number;
  jackpotZ: number;
};

export type SceneQuality = "high" | "low";

/** `getState` is read every frame, so React does not re-render for motion. */
export type GameSceneProps = { getState: () => SceneState; quality: SceneQuality };

export type VoiceStatus =
  | "idle" | "asking" | "calibrating" | "connecting" | "ready" | "reconnecting"
  | "denied" | "refused" | "failed";

export type VoiceMeter = { level: number; label: "quiet" | "whisper" | "talk" | "scream" };

export type VoiceHandlers = {
  onEvent: (event: YellEvent) => void;
  /** Local loudness, for instant feedback. */
  onMeter: (meter: VoiceMeter) => void;
  onStatus: (status: VoiceStatus) => void;
};

export type VoiceController = {
  /** Must be called from a tap or key press. */
  start: () => Promise<void>;
  calibrate: (step: "room" | "whisper" | "talk" | "scream") => Promise<void>;
  /** Marks pending yells stale. `followUpGrab` is true for a pilot or solo player. */
  beginTurn: (options: { turnId: string; followUpGrab: boolean }) => void;
  endTurn: () => void;
  stop: () => Promise<void>;
};
