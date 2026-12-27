import type { Word } from "../../shared/contract";
import { Loudness, defaults } from "./loudness";
import { createFramer, STEP_MS } from "./loudness/frames";
import { Matcher, type Signal } from "./matcher";
import { decodeWav } from "./wav";

type Options = {
  endpointMs: number;
  calibration?: typeof defaults;
  delayMs?: number;
  saboteur?: boolean;
  words?: { at: number; word: Word }[];
};

// Optional hand labels stand in for the recognizer. Partition by actual audio
// boundaries and return one scripted final (possibly empty) per endpoint.
export function replay(wav: Uint8Array, options: Options) {
  const { rate, samples } = decodeWav(wav);
  const detector = new Loudness(options.calibration);
  const matcher = new Matcher(options.endpointMs);
  const replies: { due: number; signal: Signal }[] = [];
  const endpoints: number[] = [];
  let time = 0, opened = 0, starts = 0, commands = 0, holds = 0;
  function send(signal: Signal) {
    for (const effect of matcher.dispatch(time, signal)) {
      if (effect.kind === "hold") {
        if (effect.yell > starts) opened = time - STEP_MS;
        starts = effect.yell;
        holds++;
      }
      if (effect.kind === "word") commands++;
      if (effect.kind === "ForceEndpoint") {
        const transcript = (options.words ?? []).filter(w => w.at >= opened && w.at < time)
          .map(w => w.word).join(" ");
        replies.push({
          due: time + (options.delayMs ?? 0),
          signal: { kind: "message", socket: 0, turn_order: endpoints.length, end_of_turn: true, transcript },
        });
        endpoints.push(time);
        opened = time;
      }
    }
  }
  send({ kind: "turn", turnId: "offline", followUpGrab: !options.saboteur });
  function drain() {
    while (replies.length && replies[0].due <= time) send(replies.shift()!.signal);
  }
  const push = createFramer(rate, reading => {
    if (typeof reading !== "number") return;
    time += STEP_MS;
    drain();
    send(detector.step(reading).change ?? { kind: "tick" });
    drain();
  });
  push(samples);
  push(new Float32Array(Math.ceil(rate * 0.16)));
  while (replies.length) {
    time = replies[0].due;
    drain();
  }
  return { endpointMs: options.endpointMs, starts, holds, endpoints, commands };
}
