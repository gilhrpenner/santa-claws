import { useEffect, useState } from "react";
import type { VoiceStatus, YellEvent } from "../../shared/contract";
import { monitoring, onMonitoringChange, record, type Labels, type Mode, type Renderer } from "../telemetry";
import type { SoloService } from "./service";

/** From the first sound of a yell to its first recognised command. Never looks at the command. */
export class RecognitionTimer {
  /** Undefined once a yell has been measured. */
  private yells = new Map<number, number | undefined>();
  private mode: Mode | undefined;
  private now: () => number;

  constructor(mode?: Mode, now = () => performance.now()) {
    this.mode = mode;
    this.now = now;
  }

  hear({ kind, yell }: YellEvent) {
    if (!this.mode) return;
    if (kind === "hold" && !this.yells.has(yell)) this.yells.set(yell, this.now());
    const since = this.yells.get(yell);
    if (kind !== "word" || since === undefined) return;
    this.yells.set(yell, undefined);
    record("voice.recognition_latency", this.now() - since, { mode: this.mode });
  }

  clear() {
    this.yells.clear();
  }
}

type MicLabels = Labels<"voice.microphone">;

/** One attempt to use the microphone: whether it got ready, and what ended it if not the player. */
export class MicrophoneMonitor {
  private stage: MicLabels["stage"] = "asking";
  private wasReady = false;
  private mode: Mode | undefined;

  constructor(mode?: Mode) {
    this.mode = mode;
  }

  status(value: VoiceStatus) {
    // The recogniser goes idle for a hidden tab or a long pause. That is not a failure.
    if (value === "idle") return;
    if (value === "denied" || value === "refused" || value === "failed") return this.end(value);
    if (value === "ready" || value === "calibrating") {
      this.stage = "live";
      if (!this.wasReady) this.end("ready");
      this.wasReady = true;
    } else this.stage = value;
  }

  end(result: MicLabels["result"]) {
    if (this.mode) record("voice.microphone", 1, { mode: this.mode, result, stage: this.stage });
  }
}

/** Counts each settled solo grab. A request that has to be retried only counts once it succeeds. */
export function countGrabs(service: SoloService): SoloService {
  return {
    ...service,
    async finishSolo(id, log) {
      const outcome = await service.finishSolo(id, log);
      record("game.grab", 1, { mode: "solo", round: "regular", result: outcome.status });
      return outcome;
    },
    async finishRisk(id, log) {
      const prize = await service.finishRisk(id, log);
      record("game.grab", 1, { mode: "solo", round: "jackpot", result: prize ? "caught" : "lost" });
      return prize;
    },
  };
}

/** Counts a grab of this player's own once the server has settled it. */
export function recordRaceGrab({ outcome, contested }: { outcome: "caught" | "slipped" | "miss"; contested: boolean }) {
  record("game.grab", 1, { mode: "room", round: "regular", result: contested ? "snatched" : outcome });
}

const SETTLE_MS = 2000;
const SAMPLE_MS = 10_000;
const REST_MS = 50_000;
/** Longer than any stutter: the computer slept or a debugger stopped the page. */
const ASLEEP_MS = 2000;

/** Ten seconds of frames, reduced to two numbers. */
export class FrameSample {
  private frames: number[] = [];
  private total = 0;

  add(ms: number) {
    if (ms <= 0 || ms >= ASLEEP_MS) return;
    this.frames.push(ms);
    this.total += ms;
    if (this.total < SAMPLE_MS) return;
    const sorted = this.frames.sort((a, b) => a - b);
    return {
      p95: sorted[Math.ceil(sorted.length * 0.95) - 1]!,
      rate: (sorted.length * 1000) / this.total,
    };
  }
}

/** Samples the pace of a game on screen, about once a minute. */
export function useFramePace(mode: Mode, renderer?: Renderer) {
  const [active, setActive] = useState(monitoring);
  useEffect(() => {
    setActive(monitoring());
    return onMonitoringChange(() => setActive(monitoring()));
  }, []);
  useEffect(() => {
    if (!renderer || !active) return;
    const kind = renderer;
    let frame = 0;
    let last: number | undefined;
    let sample = new FrameSample();
    let timer = setTimeout(start, SETTLE_MS);
    function start() {
      last = undefined;
      sample = new FrameSample();
      frame = requestAnimationFrame(measure);
    }
    function measure(now: number) {
      const result = last === undefined ? undefined : sample.add(now - last);
      last = now;
      if (!result) {
        frame = requestAnimationFrame(measure);
        return;
      }
      record("render.frame_time_p95", result.p95, { mode, renderer: kind });
      record("render.frame_rate", result.rate, { mode, renderer: kind });
      timer = setTimeout(start, REST_MS);
    }
    // A hidden tab draws nothing. Its gap is not a slow frame.
    const skip = () => {
      last = undefined;
    };
    document.addEventListener("visibilitychange", skip);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", skip);
    };
  }, [mode, renderer, active]);
}
