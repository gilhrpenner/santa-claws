import { slotTiers } from "../../shared/machine";
import {
  CHUTE,
  TICKS_PER_SECOND,
  type Control,
  type Phase,
  type Prize,
  type SceneState,
  type YellEvent,
} from "../../shared/contract";
import { freshPile } from "../../shared/pile";
import { evaluateLanding } from "../../shared/sim";
import { LIFT_MS, CARD_FACE_MS, PHASE_MS, UPGRADE_MS } from "../../shared/timing";
import type { Decision } from "../voice/words";
import { RoundClock } from "./clock";
import type { Outcome, SoloService, Turn } from "./service";

const duration: Partial<Record<Phase, number>> = PHASE_MS;
const { lifting: liftMs, carrying: carryMs } = PHASE_MS;

/** A run owns presentation and the locally displayed score. Only the service
 * settles the logged drops. Network time can extend a plunge, never aiming. */
export class SoloRun {
  phase: Phase = "attract";
  canes = 10;
  haul = 0;
  prizes: Prize[] = [];
  summary = false;
  busy = false;
  retry?: () => void;
  onChange?: () => void;
  filled?: boolean[];
  /** How long a new run waits for its fresh filling to rain in. */
  refillMs = 0;
  private refilled = 0;
  private decideUntil = Infinity;
  private api: SoloService;
  private now: () => number;
  private turn?: Turn;
  private clock = new RoundClock({ seed: 0 }, 0);
  private since = 0;
  private progress = 0;
  private lastSeconds = 0;
  private playedRun = false;
  private skipRequested = false;
  private slipAt = Infinity;
  private carry = 0;
  private announced = false;
  private result?: Outcome;
  /** Where the caught ball was. Its jackpot round plays for the same one. */
  private slot: number | null = null;
  private upgrade: Prize | null = null;

  constructor(
    api: SoloService,
    now = () => performance.now(),
    /** The filling in the machine. */
    public pile?: number,
  ) {
    this.api = api;
    this.now = now;
  }

  get active() {
    return this.phase === "aiming" || this.phase === "risking";
  }

  get inFlight() {
    return ["plunging", "grabbing", "lifting", "carrying", "dropping"].includes(this.phase);
  }

  get canSkip() {
    return this.playedRun && !this.retry && this.inFlight;
  }

  skip = () => {
    if (this.canSkip) this.skipRequested = true;
  };

  get seconds() {
    return Math.ceil((this.clock.state.limit - this.clock.state.tick) / TICKS_PER_SECOND);
  }

  get turnId() {
    return this.active ? this.turn?.id + "-" + this.phase : undefined;
  }

  get offer() {
    return this.result?.status === "caught" ? this.result.offer : null;
  }

  get risk() {
    return this.clock.state.mode === "risk";
  }

  /** True once the card faces the player. Only then may the page name or price the prize. */
  get opened() {
    if (this.phase === "unwrapping") return this.now() - this.since >= CARD_FACE_MS;
    return this.phase === "deciding";
  }

  private get caught() {
    return this.risk ? !!this.upgrade : this.result?.status === "caught";
  }

  private get missed() {
    return this.risk
      ? !this.upgrade && evaluateLanding(this.clock.state).status === "miss"
      : this.result?.status === "miss";
  }

  private get prize() {
    if (this.phase !== "deciding" && this.phase !== "unwrapping") return null;
    if (this.risk) return this.upgrade;
    return this.result?.status === "caught" ? this.result.prize : null;
  }

  private phaseTo(phase: Phase) {
    this.phase = phase;
    this.since = this.now();
    this.progress = 0;
    this.onChange?.();
  }

  private async request(job: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.retry = undefined;
    this.onChange?.();
    try {
      await job();
    } catch {
      this.retry = () => void this.request(job);
    } finally {
      this.busy = false;
      this.onChange?.();
    }
  }

  start = () => {
    if (this.busy) return;
    this.summary = false;
    this.canes = 10;
    this.haul = 0;
    this.prizes = [];
    if (this.playedRun && this.refillMs) {
      this.pile = freshPile();
      this.refilled = this.now() + this.refillMs;
      this.phaseTo("attract");
    } else this.next();
  };

  private next() {
    if (!this.canes) {
      this.summary = true;
      this.playedRun = true;
      this.phaseTo("attract");
      return;
    }
    void this.request(async () => {
      this.turn = await this.api.startTurn(this.pile ?? freshPile());
      const { snapshot, log, seed, pile } = this.turn;
      this.pile = pile;
      const phase = snapshot?.phase ?? "aiming";
      const elapsed = snapshot?.elapsedMs ?? 0;
      this.result = snapshot?.decision ?? undefined;
      this.slot = snapshot?.decision?.slot ?? null;
      this.upgrade = null;
      this.carry = 0;
      if (snapshot) {
        this.canes = snapshot.canes;
        this.haul = snapshot.haul;
        this.prizes = [...snapshot.prizes];
      }
      this.clock = new RoundClock(
        phase === "risking"
          ? { seed, pile, mode: "risk", jackpotSlot: this.slot ?? undefined }
          : { seed, pile, mode: "solo" },
        this.now() - elapsed,
        log,
      );
      if (phase === "deciding") this.decideUntil = this.now() + 120000 - elapsed;
      else this.clock.advance(this.now());
      this.phaseTo(phase);
    });
  }

  private bank(prize: Prize) {
    this.haul += prize.cents;
    this.prizes.push(prize);
  }

  choose = (choice: Decision) => {
    if (this.phase !== "deciding" || this.busy || this.retry || this.now() >= this.decideUntil) return;
    if (choice === "keep") this.keep();
    if (choice === "jackpot" && this.offer) this.feed();
  };

  keep = () => {
    if (this.phase !== "deciding" || !this.prize) return;
    const prize = this.prize;
    void this.request(async () => {
      await this.api.keep(this.turn!.id);
      this.bank(prize);
      this.phaseTo("attract");
    });
  };

  feed = () => {
    if (this.phase !== "deciding" || !this.offer) return;
    void this.request(async () => {
      const seed = await this.api.startRisk(this.turn!.id);
      if (seed === null) {
        this.bank(this.prize!);
        this.phaseTo("attract");
        return;
      }
      this.carry = 0;
      this.clock = new RoundClock(
        { mode: "risk", seed, pile: this.pile, jackpotSlot: this.slot ?? undefined },
        this.now(),
      );
      this.phaseTo("risking");
    });
  };

  input = (event: YellEvent, control: Control) => {
    if (this.active) this.clock.input(event, control, this.now());
  };

  save = () => {
    if (this.turnId) this.api.save?.(this.turnId, this.clock.log);
  };

  private drop() {
    this.slipAt = Infinity;
    this.skipRequested = false;
    this.phaseTo("plunging");
    if (!this.risk && !this.turn?.snapshot) this.canes--;
    void this.request(async () => {
      const { log } = this.clock;
      if (this.risk) {
        this.upgrade = await this.api.finishRisk(this.turn!.id, log);
      } else {
        this.result = await this.api.finishSolo(this.turn!.id, log);
        if (this.result.status === "snatched") this.canes++;
        if (this.result.status === "caught") {
          this.slot = this.result.slot ?? evaluateLanding(this.clock.state).nearest;
          this.decideUntil = this.now() + 120000;
        }
      }
      if (this.risk ? !this.caught && !this.missed : this.result?.status === "slipped") {
        const slip = this.risk ? evaluateLanding(this.clock.state).slipAt
          : this.result?.status === "slipped" ? this.result.slipAt : null;
        this.slipAt = (slip ?? LIFT_MS + 400) - LIFT_MS;
      }
    });
  }

  frame = () => {
    if (this.active) {
      this.clock.advance(this.now());
      this.progress = this.clock.state.tick / this.clock.state.limit;
      if (this.clock.state.grabbed) this.drop();
      else if (this.lastSeconds !== this.seconds) {
        this.lastSeconds = this.seconds;
        this.onChange?.();
      }
      return;
    }
    if (this.summary || this.retry || this.now() < this.refilled) return;
    const ms = this.risk && this.phase === "unwrapping" ? UPGRADE_MS : duration[this.phase];
    const elapsed = this.now() - this.since;
    this.progress = ms ? Math.min(1, elapsed / ms) : 0;
    if (this.busy) return;
    if (this.skipRequested) {
      this.skipRequested = false;
      if (this.caught) this.carry = 1;
      this.phaseTo(
        this.caught
          ? "unwrapping"
          : this.risk
            ? "coal"
            : this.result?.status === "snatched"
              ? "snatched"
              : "slipped",
      );
      return;
    }
    if (this.phase === "lifting" || this.phase === "carrying") {
      const flight = this.phase === "lifting" ? Math.min(elapsed, liftMs) : elapsed + liftMs;
      this.carry = Math.max(0, Math.min(1, (Math.min(flight, this.slipAt) - liftMs) / carryMs));
      if (flight >= this.slipAt) {
        this.phaseTo("slipped");
        return;
      }
    }
    if (this.opened !== this.announced) {
      this.announced = this.opened;
      this.onChange?.();
    }
    if (ms && this.progress < 1) return;
    switch (this.phase) {
      case "deciding":
        if (this.now() >= this.decideUntil) this.keep();
        break;
      case "plunging":
        this.phaseTo(!this.risk && this.result?.status === "snatched" ? "snatched" : "grabbing");
        break;
      case "grabbing":
        this.phaseTo("lifting");
        break;
      case "lifting":
        this.phaseTo(this.missed ? (this.risk ? "coal" : "slipped") : "carrying");
        break;
      case "carrying":
        this.phaseTo("dropping");
        break;
      case "dropping":
        this.phaseTo("unwrapping");
        break;
      case "slipped":
        if (this.risk) this.phaseTo("coal");
        else this.next();
        break;
      case "unwrapping":
        if (this.upgrade) {
          this.bank(this.upgrade);
          this.next();
        } else this.phaseTo("deciding");
        break;
      case "attract":
      case "coal":
      case "snatched":
        this.next();
    }
  };

  /** The live pile settles before the animation does. Our own target follows the animation. */
  private pileOverride(own: boolean, sealed: boolean, holding: boolean) {
    if (!own) return undefined;
    if (sealed) return true;
    return holding || this.phase === "slipped" ? false : undefined;
  }

  getState = (): SceneState => {
    const { state } = this.clock;
    const fields = this.clock.display();
    const landing = evaluateLanding(state, this.filled);
    const { slot } = landing;
    const aimed = state.grabbed ? (this.result ? landing.nearest : slot) : null;
    const targetSlot = this.summary || this.risk || this.missed ? null : (this.slot ?? aimed);
    const holding = (this.phase === "lifting" || this.phase === "carrying") && !this.missed;
    const removed =
      holding ||
      this.phase === "dropping" ||
      this.phase === "unwrapping" ||
      this.phase === "deciding" ||
      this.phase === "snatched" ||
      this.phase === "slipped";
    const settled = this.result?.status;
    const sealed =
      (this.phase === "plunging" || this.phase === "grabbing") &&
      (settled === "caught" || settled === "slipped");
    const slots = slotTiers.map((tier, index) => ({
      tier,
      filled:
        !this.risk &&
        // The live pile settles before the animation reaches the present.
        (this.pileOverride(targetSlot === index, sealed, holding) ??
          this.filled?.[index] ??
          (!(removed && targetSlot === index) &&
            (this.turn?.restockMs[index] ?? 0) <= (state.tick * 1000) / TICKS_PER_SECOND)),
    }));
    // Ease both trolley and pendulum to rest over the chute. Never touch
    // clock.state: a retry must settle the identical grab, even mid-carry.
    if (this.carry) {
      const t = this.carry ** 2 * (3 - 2 * this.carry);
      fields.trolleyX = fields.trolleyX * (1 - t) + CHUTE.x * t;
      fields.trolleyZ = fields.trolleyZ * (1 - t) + CHUTE.z * t;
      fields.landingX = fields.landingX * (1 - t) + CHUTE.x * t;
      fields.landingZ = fields.landingZ * (1 - t) + CHUTE.z * t;
      fields.swingX *= 1 - t;
      fields.swingZ *= 1 - t;
    }
    fields.grip = this.active && slot !== null && !slots[slot].filled ? 0 : landing.grip;
    return {
      ...fields,
      pile: this.pile,
      phase: this.phase,
      progress: this.progress,
      holding,
      slots,
      targetSlot,
      prize: this.prize,
      jackpotSlot: this.slot,
      jackpotContact: this.risk && landing.status !== "miss",
      slipAt: Number.isFinite(this.slipAt) ? this.slipAt + LIFT_MS : null,
    };
  };
}
