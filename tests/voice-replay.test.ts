import { expect, test } from "vitest";
import { replay } from "../src/voice/replay";
import { wav } from "../src/voice/wav";

test("offline replay compares splits and scripted finals without speech recognition", async () => {
  const raw = [new Int16Array(16000).fill(4096)];
  const clip = new Uint8Array(await wav(raw, 16000).arrayBuffer());
  const words = [{ at: 200, word: "left" }, { at: 900, word: "grab" }] as const;
  const run = (endpointMs: number, delayMs = 0, saboteur = false) =>
    replay(clip, { endpointMs, delayMs, saboteur, words: [...words] });
  expect(run(500)).toMatchObject({ starts: 1, endpoints: [520, 1020, 1100], commands: 2 });
  expect(run(700)).toMatchObject({ starts: 1, endpoints: [720, 1100], commands: 2 });
  expect(run(1200)).toMatchObject({ starts: 1, endpoints: [1100], commands: 2 });
  expect(run(500, 1201).commands).toBe(0);
  expect(run(500, 0, true)).toMatchObject({ endpoints: [520, 1020, 1100], commands: 1 });
});
