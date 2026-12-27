import type { Input } from "../shared/contract";
import { evaluateLanding, replay } from "../shared/sim";

export function grab(tick = 0): Input[] {
  const common = { yell: 1, tick, control: "keys" as const, player: 0 };
  return [
    { ...common, seq: 0, kind: "hold", level: 1 },
    { ...common, seq: 1, kind: "word", word: "grab" },
    { ...common, seq: 2, kind: "end" },
  ];
}

export const firstTarget = evaluateLanding(replay({ seed: 0 }, grab())).slot!;
