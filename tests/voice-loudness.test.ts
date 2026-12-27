import { expect, test } from "vitest";
import { AudioGate, createFramer } from "../src/voice/loudness/frames";
import { Loudness, profile, reference } from "../src/voice/loudness";

test.each([16000, 22050, 44100, 48000])("20 ms dB steps and 50 ms PCM at %i Hz across render blocks", rate => {
  const steps: number[] = [];
  const frames: number[] = [];
  const push = createFramer(rate, reading => {
    if (typeof reading === "number") steps.push(reading);
    else {
      expect(reading[0]).toBe(16384);
      frames.push(reading.length);
    }
  });
  const block = new Float32Array(128).fill(0.5);
  for (let i = 0; i < rate; i += 128) push(block.subarray(0, rate - i));
  expect(steps).toHaveLength(50);
  expect(steps[0]).toBeCloseTo(-6.02);
  expect(frames).toHaveLength(20);
  expect(frames.reduce((a, b) => a + b)).toBe(rate);
});

test("silence between yells, 150 ms of pre-roll, no repeated audio or setup capture", () => {
  const gate = new AudioGate();
  const frame = (n: number) => new Int16Array([n]);
  gate.frame(frame(9), false);
  expect(gate.silence(false)).toEqual([]);
  gate.silence(true);
  for (let i = 1; i <= 6; i++) expect(gate.frame(frame(i), true)[0]).toBe(0);
  expect(gate.silence(false).map(f => f[0])).toEqual([4, 5, 6]);
  expect(gate.frame(frame(7), true)[0]).toBe(7);
  gate.silence(true);
  // The muted tail of a saboteur's yell cannot become the next pre-roll.
  expect(gate.frame(frame(8), true, false)[0]).toBe(0);
  expect(gate.silence(false)).toEqual([]);
});

const calibration = { room: -62, whisper: -50, talk: -30, scream: -10 };
test("uses room and voice references, dropping an inaudible whisper", () => {
  expect(reference("room", [-60, -60, -25, -60])).toBe(-60);
  expect(reference("talk", [-80, ...Array(12).fill(-30), -6])).toBe(-30);
  expect(profile(calibration).start).toBe(-56);
  expect(profile({ ...calibration, whisper: -56 }).start).toBe(-58);
  expect(profile({ ...calibration, whisper: -59 })).toMatchObject({ start: -46, hasWhisper: false });
  const levels = [-60, -50, -40, -30, -20, -10].map(db => new Loudness(calibration).step(db).meter);
  expect(levels.map(m => m.level)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  expect(levels.map(m => m.label)).toEqual(["quiet", "whisper", "whisper", "talk", "scream", "scream"]);
});

test("minimum 120 ms, then 80 ms below threshold or 12 dB down, 6 dB rearm", () => {
  const detector = new Loudness(calibration);
  const step = (db: number) => detector.step(db).change?.kind;
  expect(step(-50)).toBe("start");
  for (let i = 0; i < 4; i++) expect(step(-58)).toBeUndefined();
  expect(step(-58)).toBe("end");
  expect(step(-53)).toBeUndefined();
  expect(step(-20)).toBe("start");
  for (let i = 0; i < 8; i++) step(-20);
  for (let i = 0; i < 3; i++) expect(step(-32)).toBeUndefined();
  expect(step(-32)).toBe("end");
  expect(step(-27)).toBeUndefined();
  expect(step(-26)).toBe("start");
});

test("dead zone, throttled changes, 500 ms repeats and a rising personal maximum", () => {
  const detector = new Loudness(calibration);
  const step = (db: number) => detector.step(db).change;
  expect(step(-30)).toEqual({ kind: "start", level: 0.6 });
  for (let i = 0; i < 12; i++) expect(step(-24.8)).toBeUndefined();
  expect(step(-24.8)).toBeUndefined();
  expect(step(-22)).toEqual({ kind: "level", level: 0.8 });
  for (let i = 0; i < 12; i++) expect(step(-5)).toBeUndefined();
  expect(step(-5)).toEqual({ kind: "level", level: 1 });
  for (let i = 0; i < 24; i++) expect(step(-5)).toBeUndefined();
  expect(step(-5)).toEqual({ kind: "level", level: 1 });
  detector.reset();
  expect(detector.range.max).toBe(-5);
});
