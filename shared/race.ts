// The multiplayer race. Each player runs their own Santa over one shared pile, as a chain of
// attempts: aim, grab, a two second flight, aim again. The browser and Convex replay the same log.
import { CHUTE, TICKS_PER_SECOND as HZ, type Input, type Prize } from "./contract";
import { initialState, runToTick, type SimState } from "./sim";
import { FLIGHT_MS, flightAt, LIFT_MS, type Ending } from "./timing";

export const RACE_MS = 30_000;
export const RACE_TICKS = (RACE_MS * HZ) / 1000;
/** Covers the spoken introduction. Inputs open when it ends. */
export const RACE_COUNTDOWN_MS = 6000;
/** From one grab until the same player can aim again. */
export const RACE_CYCLE_MS = 2000;
export const RACE_CYCLE_TICKS = (RACE_CYCLE_MS * HZ) / 1000;
/** After the buzzer, the last flight lands before the cards are revealed. */
export const RACE_SETTLE_MS = RACE_CYCLE_MS + 150;
/** A grab must arrive this soon after its own tick, and no further ahead of the server clock. */
export const RACE_LATE_MS = 1500;
export const RACE_AHEAD_MS = 250;
export const RACE_MAX_INPUTS = 800;
/** A ball somebody else got to first slides out just after the lift starts (unscaled, like slipAt). */
export const RACE_CONTESTED_SLIP_AT = LIFT_MS + 400;

/** Where and when an attempt begins. Ticks count from the start of the race. */
export type RaceStart = { tick: number; x: number; z: number };
export type RaceResult = {
  seat: number;
  balls: number;
  cents: number;
  /** 1 is best. Exact ties share a rank. */
  rank: number;
  /** Rank 1 with at least one ball. */
  winner: boolean;
  prizes: { slot: number; prize: Prize }[];
};

export const raceTick = (elapsedMs: number) => Math.floor((elapsedMs * HZ) / 1000);
/** Everybody opens at the same spot, picked per filling as in solo, so a blind grab rarely pays. */
export function firstStart(pile?: number): RaceStart {
  const { trolleyX, trolleyZ } = initialState({ seed: pile ?? 0, pile, mode: "solo" });
  return { tick: 0, x: trolleyX, z: trolleyZ };
}

/** One pilot in room mode. The buzzer never grabs by itself, so there is no tick limit. */
export function raceState(start: RaceStart, pile?: number): SimState {
  return {
    ...initialState({ seed: 0, pile, mode: "room", players: 1 }),
    limit: Infinity,
    tick: start.tick,
    trolleyX: start.x,
    trolleyZ: start.z,
  };
}

/** A catch goes to the chute. Otherwise he comes back up where he dived. Always at rest. */
export function nextStart(
  grab: { tick: number; outcome: Ending },
  at: Pick<SimState, "trolleyX" | "trolleyZ">,
): RaceStart {
  const tick = grab.tick + RACE_CYCLE_TICKS;
  return grab.outcome === "caught"
    ? { tick, x: CHUTE.x, z: CHUTE.z }
    : { tick, x: at.trolleyX, z: at.trolleyZ };
}

/** Replays one attempt. Null unless the log is well formed and its last input is a working grab. */
export function replayAttempt(start: RaceStart, log: readonly Input[], pile?: number) {
  const last = log.at(-1);
  if (!last || log.length > RACE_MAX_INPUTS || last.kind !== "word" || last.word !== "grab")
    return null;
  let tick = start.tick;
  let seq = -1;
  let highest = -1;
  const yells = new Map<number, Input["control"]>();
  for (const event of log) {
    if (
      event.player !== 0 ||
      !Number.isSafeInteger(event.tick) ||
      event.tick < tick ||
      event.tick >= RACE_TICKS ||
      !Number.isSafeInteger(event.seq) ||
      event.seq <= seq ||
      !Number.isSafeInteger(event.yell) ||
      event.yell < 0
    )
      return null;
    if (event.kind === "hold") {
      if (!(event.level >= 0 && event.level <= 1)) return null;
      if (event.yell > highest) {
        highest = event.yell;
        yells.set(highest, event.control);
      }
    }
    // A yell from before this attempt has no hold here. The simulation ignores it.
    if (yells.has(event.yell) && yells.get(event.yell) !== event.control) return null;
    ({ tick, seq } = event);
  }
  // Stop short of the last tick, so an earlier grab in the log is not mistaken for this one.
  const before = runToTick(raceState(start, pile), last.tick, log);
  if (before.grabbed) return null;
  const state = runToTick(before, last.tick + 1, log);
  return state.grabbed ? state : null;
}

/** The usual flight, played faster to fit the cycle. slipAt stays in its original, unscaled units. */
export function raceFlight(msSinceGrab: number, ending: Ending, slipAt?: number | null) {
  const ms = Math.max(0, Math.min(msSinceGrab, RACE_CYCLE_MS - 1));
  return flightAt((ms * FLIGHT_MS) / RACE_CYCLE_MS, ending, slipAt);
}

/** Most balls, then highest total value. Exact ties share a rank and a win. */
export function rankRace(
  players: readonly { seat: number; prizes: RaceResult["prizes"] }[],
): RaceResult[] {
  const totals = players.map(({ seat, prizes }) => ({
    seat,
    prizes,
    balls: prizes.length,
    cents: prizes.reduce((sum, { prize }) => sum + prize.cents, 0),
  }));
  return totals
    .map((p) => {
      const ahead = totals.filter(
        (o) => o.balls > p.balls || (o.balls === p.balls && o.cents > p.cents),
      );
      const rank = ahead.length + 1;
      return { ...p, rank, winner: rank === 1 && p.balls > 0 };
    })
    .sort((a, b) => a.rank - b.rank || a.seat - b.seat);
}
