// Shared shapes for the simulation, voice, game and 3D code. Change with care:
// several builders depend on it.

export type Word = "left" | "right" | "grab";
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
/** Trolley travel, in world units. */
export const RAIL_HALF_WIDTH = 6;
/** Present positions along the rail, left to right. Gold sits on both ends. */
export const SLOT_X = [-4.5, -3, -1.5, 0, 1.5, 3, 4.5] as const;
export type Tier = 1 | 2 | 3;
export const SLOT_TIER: readonly Tier[] = [3, 2, 1, 1, 1, 2, 3];

export type ToyShape =
  | "mug" | "hat" | "gadget" | "plush" | "bottle"
  | "shoe" | "tool" | "food" | "vehicle" | "box";

export type Prize = { name: string; cents: number; shape: ToyShape; color: string };

export type Phase =
  | "attract"   // idle, start screen behind glass
  | "aiming"
  | "plunging"
  | "lifting"   // carrying or empty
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
  /** Swing in radians. Positive means Santa hangs to the right of the trolley. */
  swing: number;
  /** Where he would land now. */
  landingX: number;
  /** 0 to 1 chance of holding on, for the marker colour. */
  grip: number;
  /** Seat 0 is the pilot. */
  players: { level: number; charge: number; breath: number; push: -1 | 0 | 1 }[];
  slots: { tier: Tier; filled: boolean }[];
  /** Slot being grabbed, if any. */
  targetSlot: number | null;
  /** Known only once unwrapped. */
  prize: Prize | null;
  elf: { visible: boolean; /** 0 to 1 wind-up before a shove. */ windup: number; dir: -1 | 1 };
  jackpotX: number;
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
