import {
  CHUTE,
  SLOTS,
  TICKS_PER_SECOND as HZ,
  type Control,
  type Direction,
  type Input,
  type Phase,
  type SceneState,
  type YellEvent,
} from "../../shared/contract";
import { BUCKETS, DISPLAY_MS, FLIGHT_MS, roomRound, TURN_MS, unpack } from "../../shared/room";
import {
  evaluateLanding,
  initialState,
  orderInputs,
  runToTick,
  sceneFields,
  type SimState,
} from "../../shared/sim";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

export type Room = NonNullable<FunctionReturnType<typeof api.rooms.live>>;
export type RoomTurn = NonNullable<Room["turn"]>;
type Motion = ReturnType<typeof sceneFields>;
const axes = ["trolleyX", "trolleyZ", "landingX", "landingZ", "swingX", "swingZ"] as const;
const ticks = (ms: number) => Math.floor((ms * HZ) / 1000);
const progress = (n: number) => Math.max(0, Math.min(1, n));

function pushDirection({
  forceX: x,
  forceZ: z,
  push,
}: SimState["players"][number]): Direction | null {
  if (!x && !z) return push;
  return Math.abs(x) > Math.abs(z) ? (x > 0 ? "right" : "left") : z > 0 ? "back" : "forward";
}

/** The authoritative log drives the trolley. Only the local player's strain,
 * charge and breath run ahead. Checkpoints never contain speculative inputs. */
export class RoomClock {
  readonly log: Input[] = [];
  readonly player: number;
  readonly forces: number[];
  state: SimState;
  localLevel = 0;
  private confirmed = new Set<string>();
  private received = new Set<number>();
  private history: SimState[];
  private pending = new Map<number, Input>();
  private yells = new Map<string, number>();
  private seq = 0;
  private yell = 0;
  private correction = { trolleyX: 0, trolleyZ: 0, landingX: 0, landingZ: 0, swingX: 0, swingZ: 0 };
  private previous: SimState;
  private fraction = 0;
  private previousTime = 0;
  private scene: SceneState;

  constructor(
    public turn: RoomTurn,
    seat: number,
  ) {
    this.player = turn.order.indexOf(seat);
    this.forces = turn.order.map(() => 0);
    this.state = initialState(roomRound(turn.seed, turn.order.length));
    this.previous = this.state;
    this.history = [this.state];
    this.scene = this.draw(sceneFields(this.state), 0);
  }

  get ready() {
    return this.received.size === BUCKETS;
  }
  getState = () => this.scene;

  private seek(to: number) {
    while (!this.state.grabbed && this.state.tick < to) {
      const next = Math.min(to, (Math.floor(this.state.tick / 30) + 1) * 30);
      this.previous =
        next === this.state.tick + 1 ? this.state : runToTick(this.state, next - 1, this.log);
      this.state = runToTick(this.previous, next, this.log);
      if (this.state.tick % 30 === 0 && !this.state.grabbed) this.history.push(this.state);
    }
  }

  // Interpolate the same way as solo. A 60 Hz display and the server's tick
  // boundaries are not phase-locked, even when the network is perfect.
  private pose() {
    const fields = sceneFields(this.state);
    if (!this.state.grabbed) {
      const previous = sceneFields(this.previous);
      for (const axis of axes)
        fields[axis] = previous[axis] + (fields[axis] - previous[axis]) * this.fraction;
    }
    return fields;
  }

  receive(bucket: number, rows: number[][]) {
    let earliest = Infinity;
    const fresh: Input[] = [];
    for (const row of rows) {
      const key = row[1] + ":" + row[2];
      if (this.confirmed.has(key)) continue;
      this.confirmed.add(key);
      const input = unpack(row);
      if (input.player === this.player) {
        this.seq = Math.max(this.seq, input.seq);
        this.yell = Math.max(this.yell, input.yell);
        this.pending.delete(input.seq);
      }
      fresh.push(input);
      earliest = Math.min(earliest, input.tick);
    }
    this.received.add(bucket);
    if (fresh.length) {
      this.log.push(...fresh);
      this.log.sort(orderInputs);
    }
    if (earliest < this.state.tick) {
      const before = this.pose();
      const to = this.state.tick;
      while (this.history.at(-1)!.tick > earliest) this.history.pop();
      this.state = this.history.at(-1)!;
      this.seek(to);
      const after = this.pose();
      // Preserve the current pose on this frame, then ease out the difference.
      for (const axis of axes) this.correction[axis] += before[axis] - after[axis];
    }
    return fresh;
  }

  predict(event: YellEvent, control: Control, now: number) {
    const elapsed = now - this.turn.startsAt;
    if (!this.ready || elapsed < 0 || elapsed >= TURN_MS || this.turn.outcome) return;
    if (event.kind === "word" && event.word === "grab" && this.player !== 0) return;
    const id = control + event.yell;
    if (event.kind === "hold" && !this.yells.has(id)) this.yells.set(id, ++this.yell);
    const yell = this.yells.get(id);
    if (yell === undefined) return;
    const seq = ++this.seq;
    const message = { ...event, yell };
    if (event.kind !== "word" || event.word !== "grab") {
      this.pending.set(seq, {
        ...message,
        player: this.player,
        seq,
        control,
        tick: ticks(elapsed),
      });
    }
    return { seq, at: now, control, event: message, turnId: this.turn.id };
  }

  reject(seq: number) {
    this.pending.delete(seq);
  }

  frame(now: number) {
    if (!this.ready) return;
    const elapsed = now - this.turn.startsAt;
    const to = Math.max(0, ticks(elapsed - DISPLAY_MS));
    this.seek(Math.min(to, this.turn.tick ?? this.state.limit));
    this.fraction = progress(((elapsed - DISPLAY_MS) * HZ) / 1000 - this.state.tick);
    const fields = this.pose();
    const dt = Math.max(0, now - this.previousTime);
    const correction = this.correction;
    const distance = Math.max(
      Math.hypot(correction.landingX, correction.landingZ),
      Math.hypot(correction.trolleyX, correction.trolleyZ),
    );
    const ease = Math.min(1 - Math.exp(-dt / 65), 0.4 / Math.max(0.4, distance));
    for (const axis of axes) {
      correction[axis] *= 1 - ease;
      fields[axis] += correction[axis];
    }

    // A skipped animation frame can stack a fast shove on top of a rewind.
    // Ease that excess on subsequent frames too. Never alter the actual tick,
    // grip or target, and let a rejoining player start at the current pose.
    if (this.previousTime && this.scene.phase === "aiming") {
      const travel = Math.hypot(
        fields.trolleyX - this.scene.trolleyX,
        fields.trolleyZ - this.scene.trolleyZ,
      );
      if (travel > 0.75) {
        for (const axis of axes) {
          const extra = (this.scene[axis] - fields[axis]) * (1 - 0.75 / travel);
          fields[axis] += extra;
          correction[axis] += extra;
        }
      }
    }
    this.previousTime = now;

    let local = this.state;
    if (!this.turn.outcome && !this.state.grabbed) {
      const predicted = [...this.pending.values()];
      // A slow acknowledgement can outlive the display delay. Rewind the
      // prediction too, without erasing a confirmed remote shove.
      const first = Math.min(this.state.tick, ...predicted.map((i) => i.tick));
      const base = first === this.state.tick ? this.state : this.history[Math.floor(first / 30)];
      local = runToTick(
        base,
        ticks(elapsed) + 1,
        predicted.length ? [...this.log, ...predicted].sort(orderInputs) : this.log,
      );
    }
    for (const [i, player] of fields.players.entries()) {
      const source = (i === this.player ? local : this.state).players[i];
      player.level = Math.max(source.level, i === this.player ? this.localLevel : 0);
      player.charge = source.charge;
      player.breath = source.breath;
      player.push = pushDirection(source);
      this.forces[i] = Math.hypot(source.forceX, source.forceZ);
    }
    this.scene = this.draw(fields, elapsed - DISPLAY_MS);
  }

  private draw(fields: Motion, elapsed: number): SceneState {
    const { tick, outcome, filled, result } = this.turn;
    const flight = tick === null ? -1 : elapsed - (tick * 1000) / HZ;
    const dropping = flight >= 0 && !!outcome;
    let phase: Phase = "aiming";
    let p = progress(elapsed / TURN_MS);
    let carry = 0;
    const targetSlot = dropping ? evaluateLanding(this.state).slot : null;
    if (dropping) {
      const slip =
        outcome === "miss"
          ? 1500
          : 900 + ((Math.imul(this.turn.seed ^ tick!, 0x9e3779b1) >>> 0) / 2 ** 32) * 1800;
      const failed = outcome !== "caught";
      carry = progress(((failed ? Math.min(slip, flight) : flight) - 1500) / 1300);
      if (failed && flight >= slip) {
        phase = "slipped";
        p = progress((flight - slip) / 800);
      } else if (flight < 450) {
        phase = "plunging";
        p = flight / 450;
      } else if (flight < 750) {
        phase = "grabbing";
        p = (flight - 450) / 300;
      } else if (flight < 1500) {
        phase = "lifting";
        p = (flight - 750) / 750;
      } else if (flight < 2800) {
        phase = "carrying";
        p = carry;
      } else if (flight < FLIGHT_MS || !result) {
        phase = "dropping";
        p = progress((flight - 2800) / 700);
      } else {
        phase = "unwrapping";
        p = progress((flight - FLIGHT_MS) / 720);
      }
      for (const player of fields.players) {
        player.level = player.charge = 0;
        player.push = null;
      }
    }
    const holding = (phase === "lifting" || phase === "carrying") && outcome !== "miss";
    const slots = SLOTS.map(({ tier }, i) => {
      // The take commits before delayed playback reaches the plunge. No
      // other pilot can empty a slot on this machine during our turn.
      if (outcome === "caught" && !dropping) return { tier, filled: true };
      if (targetSlot !== i) return { tier, filled: filled[i] };
      if (phase === "plunging" || phase === "grabbing") return { tier, filled: true };
      return { tier, filled: !holding && phase !== "slipped" && filled[i] };
    });
    if (carry) {
      const t = carry ** 2 * (3 - 2 * carry);
      fields.trolleyX += (CHUTE.x - fields.trolleyX) * t;
      fields.landingX += (CHUTE.x - fields.landingX) * t;
      fields.trolleyZ += (CHUTE.z - fields.trolleyZ) * t;
      fields.landingZ += (CHUTE.z - fields.landingZ) * t;
      fields.swingX *= 1 - t;
      fields.swingZ *= 1 - t;
    }
    return {
      ...fields,
      phase,
      progress: p,
      targetSlot,
      slots,
      holding,
      prize: phase === "unwrapping" ? (result?.prize ?? null) : null,
    };
  }
}
