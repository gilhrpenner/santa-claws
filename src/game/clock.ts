import { TICKS_PER_SECOND, type Control, type Input, type YellEvent } from "../../shared/contract";
import {
  initialState,
  runToTick,
  sceneFields,
  step,
  type Round,
  type SimState,
} from "../../shared/sim";

/** Advance to the input timestamp as well as on animation frames. This keeps
 * release timing exact even if a browser skips several consecutive frames. */
export class RoundClock {
  readonly log: Input[] = [];
  state: SimState;
  private previous: SimState;
  private consumed = 0;
  private fraction = 0;
  private yells = new Map<string, number>();
  private readonly start: number;
  private nextYell = 1;

  constructor(round: Round, start: number, saved: Input[] = []) {
    this.previous = this.state = initialState(round);
    this.start = start;
    this.log.push(...saved);
    // Controllers restart their own counters on reload.
    for (const event of saved) this.nextYell = Math.max(this.nextYell, event.yell + 1);
  }

  input(event: YellEvent, control: Control, now: number) {
    this.advance(now);
    if (this.state.grabbed || this.log.length >= 400) return;
    // Key and voice controllers have independent counters, including after fallback.
    const key = control + event.yell;
    if (!this.yells.has(key) && event.kind === "hold") this.yells.set(key, this.nextYell++);
    const yell = this.yells.get(key);
    if (yell === undefined) return;
    this.log.push({
      ...event,
      yell,
      control,
      player: 0,
      seq: this.log.length,
      tick: this.state.tick,
    });
  }

  advance(now: number) {
    const ticks = ((now - this.start) * TICKS_PER_SECOND) / 1000;
    const to = Math.floor(ticks);
    this.fraction = ticks - to;
    if (this.state.grabbed || to <= this.state.tick) return;
    const pending = this.log.slice(this.consumed);
    while (this.consumed < this.log.length && this.log[this.consumed].tick < to) this.consumed++;
    const skip = to > this.state.tick + 1;
    this.previous = skip ? runToTick(this.state, to - 1, pending) : this.state;
    this.state = step(this.previous, pending);
  }

  /** Interpolate just the drawing, never the logged inputs or the grab outcome. */
  display() {
    const fields = sceneFields(this.state);
    if (!this.state.grabbed) {
      const a = sceneFields(this.previous);
      for (const key of [
        "trolleyX",
        "trolleyZ",
        "swingX",
        "swingZ",
        "landingX",
        "landingZ",
        "jackpotX",
        "jackpotZ",
      ] as const) {
        fields[key] = a[key] + (fields[key] - a[key]) * this.fraction;
      }
    }
    return fields;
  }
}
