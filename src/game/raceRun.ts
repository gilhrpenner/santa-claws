import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import {
  CHUTE,
  SLOTS,
  TICKS_PER_SECOND as HZ,
  type Control,
  type Input,
  type SceneState,
  type YellEvent,
} from "../../shared/contract";
import {
  nextStart,
  RACE_CYCLE_MS,
  RACE_MAX_INPUTS,
  RACE_MS,
  raceFlight,
  raceState,
  type RaceStart,
} from "../../shared/race";
import { evaluateLanding, runToTick, sceneFields, type SimState } from "../../shared/sim";
import { FLIGHT_MS, LIFT_MS } from "../../shared/timing";

export type Room = NonNullable<FunctionReturnType<typeof api.rooms.live>>;
export type Race = NonNullable<Room["race"]>;
type Mine = Race["mine"];
type Settled = NonNullable<Mine["last"]>;
type Flight = {
  attempt: number;
  tick: number;
  /** Santa as he let go of the rails. */
  state: SimState;
  slot: number | null;
  /** What to go back to if the server turns the grab down. */
  before?: SimState;
  /** The voice yell that called it, which may then call it again. */
  yell?: number;
  last?: Settled;
};

const axes = ["trolleyX", "trolleyZ", "landingX", "landingZ", "swingX", "swingZ"] as const;
const msAt = (tick: number) => (tick * 1000) / HZ;
const pace = RACE_CYCLE_MS / FLIGHT_MS;
/** Hands closed, waiting to hear whose ball it is. */
const HOLD_MS = LIFT_MS * pace - 1;
const smooth = (n: number) => {
  const t = Math.max(0, Math.min(1, n));
  return t * t * (3 - 2 * t);
};

/**
 * One player's own Santa in a race. He answers at once, and the server replays each attempt when
 * it is sent with its grab. All times are server milliseconds.
 */
export class RaceRun {
  private attempt = -1;
  private start: RaceStart = { tick: 0, x: 0, z: 0 };
  private log: Input[] = [];
  private consumed = 0;
  private state!: SimState;
  private previous!: SimState;
  private fraction = 0;
  private yells = new Map<string, number>();
  /** One long yell repeats its words as it is recognised. It only dives once. */
  private spent = new Set<number>();
  private flight?: Flight;
  private retryUntil = -Infinity;
  private retries = 0;
  /** The voice yell that called the last grab, until it ends. */
  private grabbing?: number;
  /**
   * Goes up when the yell of the last grab is still going as the next attempt starts. The matcher
   * ignores the rest of such a yell, so in a noisy room it has to begin again.
   */
  ear = 0;
  private scene: SceneState;
  /** Time on the race clock, negative during the countdown. */
  ms = -Infinity;

  constructor(
    private race: Race,
    private seat: number,
  ) {
    this.receive(race);
    this.scene = this.draw();
  }

  getState = () => this.scene;

  /** Names the attempt on screen, so each one gets its own sounds. */
  get turnId() {
    return [this.race.id, this.flight?.attempt ?? this.attempt, this.retries].join("-");
  }

  get phase() {
    if (this.ms < 0) return "countdown";
    if (!this.flight && this.ms >= RACE_MS) return "finishing";
    return this.scene.phase;
  }

  get active() {
    return !this.flight && this.ms >= 0 && this.ms < RACE_MS;
  }

  get missed() {
    return this.flight?.last?.outcome === "miss";
  }

  /** My balls so far. The newest one counts once it is over the chute. */
  get balls() {
    const all = this.race.players.find((p) => p.seat === this.seat)?.collected ?? [];
    const carrying = this.flight?.last?.outcome === "caught" && this.scene.phase !== "dropping";
    return carrying ? all.slice(0, -1) : all;
  }

  /** Never one of the commands: a screen reader would say it into the open mic. */
  get message() {
    if (this.ms < this.retryUntil) return "Too late! Try again!";
    const last = this.flight?.last;
    if (last?.outcome === "caught") return this.scene.phase === "dropping" ? "Got it!" : "";
    if (!last || this.scene.phase !== "slipped") return "";
    return last.contested ? "Somebody beat you to it!" : last.outcome === "miss" ? "Missed!" : "Slipped!";
  }

  /** Takes in the live race. Returns the result of a grab made here, once. */
  receive(race: Race): Settled | undefined {
    this.race = race;
    const { attempt, start, last } = race.mine;
    if (attempt === this.attempt) return;
    const { flight } = this;
    const own = !!flight && !flight.last && attempt === flight.attempt + 1 && last?.tick === flight.tick;
    if (own) flight.last = last!;
    else {
      // Back after a reload, perhaps in the middle of a flight.
      this.flight = last
        ? {
            attempt: attempt - 1,
            tick: last.tick,
            state: raceState(last, race.pile),
            slot: last.slot,
            last,
          }
        : undefined;
    }
    this.attempt = attempt;
    this.begin(start);
    return own ? last! : undefined;
  }

  private begin(start: RaceStart) {
    this.start = start;
    this.state = this.previous = raceState(start, this.race.pile);
    this.log = [];
    this.consumed = 0;
    this.fraction = 0;
    this.yells.clear();
  }

  private advance(ms: number) {
    const ticks = (ms * HZ) / 1000;
    const to = Math.floor(ticks);
    // The clock can step back a little when a faster ping corrects it.
    if (to < this.state.tick) return;
    this.fraction = ticks - to;
    if (to === this.state.tick) return;
    const pending = this.log.slice(this.consumed);
    while (this.consumed < this.log.length && this.log[this.consumed]!.tick < to) this.consumed++;
    this.previous = runToTick(this.state, to - 1, pending);
    this.state = runToTick(this.previous, to, pending);
  }

  frame(now: number) {
    this.ms = now - this.race.startsAt;
    if (this.flight?.last && this.ms >= msAt(this.start.tick)) {
      this.flight = undefined;
      if (this.grabbing !== undefined) this.ear++;
      this.grabbing = undefined;
    }
    // After the buzzer he just swings to rest.
    if (!this.flight && this.ms >= 0) this.advance(this.ms);
    this.scene = this.draw();
  }

  /** Steers at once. A grab returns the attempt to send. */
  input(event: YellEvent, control: Control, now: number) {
    this.frame(now);
    if (control === "voice" && event.kind === "end" && event.yell === this.grabbing) this.grabbing = undefined;
    if (!this.active) return;
    const { log } = this;
    const grab = event.kind === "word" && event.word === "grab";
    const key = control + event.yell;
    const fresh = event.kind === "hold" && !this.yells.has(key);
    // Always leave room for one more yell and its grab.
    if (log.length >= RACE_MAX_INPUTS - (grab ? 0 : fresh ? 1 : 2)) return;
    if (grab && control === "voice" && this.spent.has(event.yell)) return;
    if (fresh) this.yells.set(key, this.yells.size + 1);
    const yell = this.yells.get(key);
    if (yell === undefined) return;
    log.push({ ...event, yell, control, player: 0, seq: log.length, tick: this.state.tick });
    if (!grab) return;
    const state = runToTick(this.state, this.state.tick + 1, log.slice(this.consumed));
    if (!state.grabbed) {
      log.pop();
      return;
    }
    if (control === "voice") {
      this.spent.add(event.yell);
      this.grabbing = event.yell;
    }
    const { slots } = this.race;
    this.flight = {
      attempt: this.attempt,
      tick: this.state.tick,
      state,
      slot: evaluateLanding(state, slots.map((s) => s.filled)).slot,
      before: this.state,
      yell: control === "voice" ? event.yell : undefined,
    };
    this.retryUntil = -Infinity;
    this.scene = this.draw();
    return { attempt: this.attempt, log: [...log], generations: slots.map((s) => s.generation) };
  }

  /** The server did not take the grab. Aim on, unless the race is over for this player. */
  reject(attempt: number, over: boolean) {
    const { flight } = this;
    if (!flight?.before || flight.last || flight.attempt !== attempt) return;
    if (over) {
      const { trolleyX: x, trolleyZ: z } = flight.state;
      const { tick } = flight;
      flight.last = { tick, outcome: "miss", contested: false, slot: null, slipAt: null, x, z };
      this.begin(nextStart({ tick, outcome: "miss" }, flight.state));
      return;
    }
    this.log.pop();
    this.state = this.previous = flight.before;
    if (flight.yell !== undefined) this.spent.delete(flight.yell);
    this.flight = undefined;
    this.grabbing = undefined;
    this.retries++;
    this.retryUntil = this.ms + 1200;
  }

  private draw(): SceneState {
    const { flight, race } = this;
    const filled = race.slots.map((s) => s.filled);
    if (!flight) {
      const fields = sceneFields(this.state, filled);
      const before = sceneFields(this.previous, filled);
      for (const axis of axes) fields[axis] = before[axis] + (fields[axis] - before[axis]) * this.fraction;
      return {
        ...fields,
        phase: "aiming",
        progress: Math.max(0, Math.min(1, this.ms / RACE_MS)),
        targetSlot: null,
        slots: SLOTS.map(({ tier }, i) => ({ tier, filled: filled[i]! })),
        holding: false,
        prize: null,
      };
    }

    const { last, state } = flight;
    const elapsed = Math.max(0, this.ms - msAt(flight.tick));
    const { phase, progress, carry } = last
      ? raceFlight(elapsed, last.outcome, last.slipAt)
      : raceFlight(Math.min(elapsed, HOLD_MS), "caught");
    const targetSlot = last ? (last.outcome === "miss" ? null : last.slot) : flight.slot;
    const holding = (phase === "lifting" || phase === "carrying") && targetSlot !== null;
    const fields = sceneFields(state, filled);
    // A catch is carried to the chute. Anything else ends above the spot where he dived.
    let toChute = smooth(carry);
    let calm = toChute;
    if (last && last.outcome !== "caught") {
      const from = last.outcome === "slipped" ? (last.slipAt ?? LIFT_MS) * pace : HOLD_MS;
      const back = smooth((elapsed - from) / (RACE_CYCLE_MS - from));
      toChute *= 1 - back;
      calm = Math.max(calm, back);
    }
    fields.trolleyX += (CHUTE.x - fields.trolleyX) * toChute;
    fields.trolleyZ += (CHUTE.z - fields.trolleyZ) * toChute;
    fields.landingX += (fields.trolleyX - fields.landingX) * calm;
    fields.landingZ += (fields.trolleyZ - fields.landingZ) * calm;
    fields.swingX *= 1 - calm;
    fields.swingZ *= 1 - calm;
    for (const player of fields.players) {
      player.level = player.charge = 0;
      player.push = null;
    }
    return {
      ...fields,
      phase,
      progress,
      targetSlot,
      slipAt: last?.slipAt ?? null,
      // The live pile settles before the picture does. My own target follows the picture.
      slots: SLOTS.map(({ tier }, i) => ({
        tier,
        filled:
          targetSlot === i
            ? phase === "plunging" || phase === "grabbing"
            : filled[i]!,
      })),
      holding,
      prize: null,
    };
  }
}
