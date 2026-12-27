import { slotTiers } from "../../shared/machine";
import {
  TICKS_PER_SECOND,
  type Control,
  type Phase,
  type Prize,
  type SceneState,
  type YellEvent,
} from "../../shared/contract";
import { evaluateLanding } from "../../shared/sim";
import { RoundClock } from "./clock";
import type { Outcome, SoloService, Turn } from "./service";

const duration: Partial<Record<Phase, number>> = {
  plunging: 420,
  lifting: 460,
  slipped: 800,
  snatched: 1000,
  coal: 1100,
  unwrapping: 720,
};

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
  private decideUntil = Infinity;
  private api: SoloService;
  private now: () => number;
  private turn?: Turn;
  private clock = new RoundClock({ seed: 0 }, 0);
  private since = 0;
  private progress = 0;
  private lastSeconds = 0;
  private result?: Outcome;
  private upgrade: Prize | null = null;

  constructor(api: SoloService, now = () => performance.now()) {
    this.api = api;
    this.now = now;
  }

  get active() {
    return this.phase === "aiming" || this.phase === "risking";
  }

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
    this.next();
  };

  private next() {
    if (!this.canes) {
      this.summary = true;
      this.phaseTo("attract");
      return;
    }
    void this.request(async () => {
      this.turn = await this.api.startTurn();
      const { snapshot, log, seed } = this.turn;
      const phase = snapshot?.phase ?? "aiming";
      const elapsed = snapshot?.elapsedMs ?? 0;
      this.result = snapshot?.decision ?? undefined;
      this.upgrade = null;
      if (snapshot) {
        this.canes = snapshot.canes;
        this.haul = snapshot.haul;
        this.prizes = [...snapshot.prizes];
      }
      this.clock = new RoundClock(
        { seed, mode: phase === "risking" ? "risk" : "solo" },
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
      this.clock = new RoundClock({ mode: "risk", seed }, this.now());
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
    this.phaseTo("plunging");
    if (!this.risk && !this.turn?.snapshot) this.canes--;
    void this.request(async () => {
      const { log } = this.clock;
      if (this.risk) {
        this.upgrade = await this.api.finishRisk(this.turn!.id, log);
      } else {
        this.result = await this.api.finishSolo(this.turn!.id, log);
        if (this.result.status === "snatched") this.canes++;
        if (this.result.status === "caught") this.decideUntil = this.now() + 120000;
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
    if (this.summary || this.retry) return;
    const ms = this.risk && this.phase === "unwrapping" ? 1650 : duration[this.phase];
    this.progress = ms ? Math.min(1, (this.now() - this.since) / ms) : 0;
    if (this.busy || (ms && this.progress < 1)) return;
    switch (this.phase) {
      case "deciding":
        if (this.now() >= this.decideUntil) this.keep();
        break;
      case "plunging":
        this.phaseTo(!this.risk && this.result?.status === "snatched" ? "snatched" : "lifting");
        break;
      case "lifting":
        if (this.risk) this.phaseTo(this.upgrade ? "unwrapping" : "coal");
        else this.phaseTo(this.result?.status === "caught" ? "unwrapping" : "slipped");
        break;
      case "unwrapping":
        if (this.upgrade) {
          this.bank(this.upgrade);
          this.next();
        } else this.phaseTo("deciding");
        break;
      case "attract":
      case "coal":
      case "slipped":
      case "snatched":
        this.next();
    }
  };

  getState = (): SceneState => {
    const { state } = this.clock;
    const targetSlot = state.grabbed && !this.summary ? evaluateLanding(state).slot : null;
    const removed =
      this.phase === "lifting" ||
      this.phase === "unwrapping" ||
      this.phase === "deciding" ||
      this.phase === "snatched";
    const slots = slotTiers.map((tier, index) => ({
      tier,
      filled:
        !this.risk &&
        (this.filled?.[index] ??
          (!(removed && targetSlot === index) &&
            (this.turn?.restockMs[index] ?? 0) <= (state.tick * 1000) / TICKS_PER_SECOND)),
    }));
    return {
      ...this.clock.display(),
      phase: this.phase,
      progress: this.progress,
      slots,
      targetSlot,
      prize: this.prize,
    };
  };
}
