import { beforeEach, expect, test, vi } from "vitest";
import { countGrabs, FrameSample, MicrophoneMonitor, RecognitionTimer, recordRaceGrab } from "../src/game/monitoring";
import type { SoloService } from "../src/game/service";
import { metricFilter, record, type Labels } from "../src/telemetry";

vi.mock("../src/telemetry", async (original) => ({
  ...(await original<typeof import("../src/telemetry")>()),
  record: vi.fn(),
}));
const sent = vi.mocked(record);
beforeEach(() => sent.mockClear());

test("one page load can only send so many of each metric", () => {
  const filter = metricFilter();
  const grab = { name: "game.grab", type: "counter" as const, value: 7,
    attributes: { mode: "solo", round: "regular", result: "miss" } };
  const kept = Array.from({ length: 500 }, () => filter(grab)).filter(Boolean);
  expect(kept).toHaveLength(60);
  expect(kept[0]!.value).toBe(1);
  const latency = { name: "voice.recognition_latency", type: "distribution" as const, value: 1e9,
    attributes: { mode: "solo" } };
  expect(filter(latency)?.value).toBe(20_000);
  expect(filter({ ...latency, value: -1 })).toBeNull();
  expect(filter({ ...latency, attributes: {} })).toBeNull();
});

test("recognition time runs from the start of a yell to its first word, once", () => {
  let now = 100;
  const timer = new RecognitionTimer("room", () => now);
  timer.hear({ kind: "hold", yell: 1, level: 0.5 });
  now = 300;
  timer.hear({ kind: "hold", yell: 1, level: 0.9 });
  timer.hear({ kind: "end", yell: 1 });
  timer.hear({ kind: "hold", yell: 2, level: 0.5 });
  now = 700;
  timer.hear({ kind: "word", yell: 1, word: "left" });
  // A second command and the retry of a rejected one are not new measurements.
  timer.hear({ kind: "word", yell: 1, word: "right" });
  timer.hear({ kind: "hold", yell: 1, level: 1 });
  timer.hear({ kind: "word", yell: 1, word: "left" });
  expect(sent.mock.calls).toEqual([["voice.recognition_latency", 600, { mode: "room" }]]);
  // A new turn forgets yells that never became a word.
  timer.clear();
  timer.hear({ kind: "word", yell: 2, word: "grab" });
  expect(sent).toHaveBeenCalledTimes(1);

  const unmonitored = new RecognitionTimer();
  unmonitored.hear({ kind: "hold", yell: 1, level: 1 });
  unmonitored.hear({ kind: "word", yell: 1, word: "grab" });
  expect(sent).toHaveBeenCalledTimes(1);
});

test("microphone failures say when they happened, and a hidden tab is not one", () => {
  const results = (run: (mic: MicrophoneMonitor) => void) => {
    sent.mockClear();
    run(new MicrophoneMonitor("solo"));
    return sent.mock.calls.map(([, , labels]) => {
      const { result, stage } = labels as Labels<"voice.microphone">;
      return `${result} ${stage}`;
    });
  };
  const play = (mic: MicrophoneMonitor) => {
    mic.status("asking");
    mic.status("connecting");
    mic.status("calibrating");
    mic.status("ready");
  };
  expect(results((mic) => { mic.status("asking"); mic.status("denied"); })).toEqual(["denied asking"]);
  expect(results((mic) => { mic.status("asking"); mic.end("timeout"); })).toEqual(["timeout asking"]);
  expect(results((mic) => { mic.status("connecting"); mic.status("refused"); })).toEqual(["refused connecting"]);
  expect(results((mic) => { play(mic); mic.status("idle"); })).toEqual(["ready live"]);
  expect(results((mic) => { play(mic); mic.status("failed"); })).toEqual(["ready live", "failed live"]);
  expect(results((mic) => {
    play(mic);
    mic.status("reconnecting");
    mic.status("ready");
    mic.status("reconnecting");
    mic.status("failed");
  })).toEqual(["ready live", "failed reconnecting"]);
});

test("a solo grab counts when it settles, not when its request fails", async () => {
  const prize = { name: "Secret", cents: 1, shape: "box", color: "" } as const;
  const finishSolo = vi.fn<SoloService["finishSolo"]>()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({ status: "caught", prize, offer: null })
    .mockResolvedValueOnce({ status: "slipped", slipAt: 900 });
  const finishRisk = vi.fn<SoloService["finishRisk"]>().mockResolvedValueOnce(prize).mockResolvedValueOnce(null);
  const service = countGrabs({ finishSolo, finishRisk } as unknown as SoloService);
  await expect(service.finishSolo("private", [])).rejects.toThrow("Offline");
  expect(sent).not.toHaveBeenCalled();
  expect(await service.finishSolo("private", [])).toEqual({ status: "caught", prize, offer: null });
  await service.finishSolo("private", []);
  expect(await service.finishRisk("private", [])).toBe(prize);
  expect(await service.finishRisk("private", [])).toBeNull();
  expect(sent.mock.calls).toEqual([
    ["game.grab", 1, { mode: "solo", round: "regular", result: "caught" }],
    ["game.grab", 1, { mode: "solo", round: "regular", result: "slipped" }],
    ["game.grab", 1, { mode: "solo", round: "jackpot", result: "caught" }],
    ["game.grab", 1, { mode: "solo", round: "jackpot", result: "lost" }],
  ]);
});

test("a race grab reports how it settled, and tells a lost ball from a slip", () => {
  const last = { tick: 9, slot: 4, x: 1, z: 1, slipAt: null };
  recordRaceGrab({ ...last, outcome: "caught", contested: false } as Parameters<typeof recordRaceGrab>[0]);
  recordRaceGrab({ outcome: "slipped", contested: false });
  recordRaceGrab({ outcome: "slipped", contested: true });
  expect(sent.mock.calls).toEqual(["caught", "slipped", "snatched"].map((result) =>
    ["game.grab", 1, { mode: "room", round: "regular", result }]));
});

test("ten seconds of frames become a rate and a 95th percentile", () => {
  const sample = new FrameSample();
  let result: ReturnType<FrameSample["add"]>;
  let frames = 0;
  sample.add(60_000); // The computer slept.
  while (!result) result = sample.add(++frames % 10 ? 16 : 100);
  expect(result.p95).toBe(100);
  expect(result.rate).toBeCloseTo(1000 / 24.4, 0);
});

test("scene readiness accepts just one bounded 3D timing and drops unrelated labels", () => {
  const filter = metricFilter();
  const metric = { name: "render.scene_ready", type: "distribution" as const, value: 1450.4 };
  expect(filter({ ...metric, attributes: { renderer: "flat" } })).toBeNull();
  expect(filter({ ...metric, attributes: { renderer: "high", extra: "discard" } })).toMatchObject({
    unit: "millisecond", value: 1450, attributes: { renderer: "high" },
  });
  expect(filter({ ...metric, attributes: { renderer: "low" } })).toBeNull();
});
