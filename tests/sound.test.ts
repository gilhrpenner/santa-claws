import { expect, test } from "vitest";
import type { Phase, SceneState } from "../shared/contract";
import { SoundEvents, type Frame } from "../src/sound/events";
import { mixLevel, quietGain } from "../src/sound/mixer";
import { music } from "../src/sound/music";
import { idleState } from "../src/scene/idle";
import { samples } from "../shared/samples";

function scene(phase: Phase, progress = 0, patch: Partial<SceneState> = {}): SceneState {
  return { ...idleState, phase, progress, ...patch };
}

function timeline() {
  const events = new SoundEvents();
  let time = 0;
  return (state: SceneState, extra?: Omit<Frame, "state">) =>
    events.read({ state, ...extra }, (time += 20));
}

test("phase crossings fire once through stalls, duplicate frames, rewind and log replay", () => {
  const read = timeline();
  const flight = [
    scene("aiming"),
    scene("plunging"),
    scene("plunging", 1),
    scene("grabbing", 0.18),
    scene("grabbing", 0.32),
    scene("lifting"),
    scene("carrying"),
    scene("dropping", 0.12),
    scene("dropping", 0.51),
    scene("unwrapping", 0.4, { prize: samples[1][0] }),
    scene("deciding"),
  ];
  const play = () =>
    flight.flatMap((state) =>
      [state, state, { ...state, progress: 0 }].flatMap((s) => read(s, { turn: "first" }).cues),
    );
  expect(play()).toEqual(["plunge", "grab", "lift", "carry", "drop", "clatter", "gold"]);
  expect(play()).toEqual([]);
  expect(read(scene("aiming"), { turn: "second" }).cues).toEqual([]);
  expect(read(scene("grabbing", 0.5), { turn: "first" }).cues).toEqual([]);
  expect(read(scene("plunging")).cues).toEqual(["plunge"]);
  expect(read(scene("snatched")).cues).toEqual(["snatched"]);
});

test("reload baselines skip old events, new turns can skip phases, and price adds bells", () => {
  for (const [tier, cue] of ["unwrap", "gold", "jackpot"].entries()) {
    const read = timeline();
    const prize = samples[tier][0];
    const rejoin = scene("unwrapping", 0.7, { prize });
    expect(read(rejoin).cues).toEqual([]);
    expect(read(rejoin).cues).toEqual([]);
    expect(read(scene("aiming", 0.8), { turn: "live", seconds: 4 }).cues).toEqual([]);
    expect(read(scene("aiming", 0.8), { seconds: 5 }).cues).toEqual([]);
    expect(read(scene("aiming", 0.8), { seconds: 4 }).cues).toEqual([]);
    expect(read(scene("unwrapping", 0, { prize })).cues).toEqual([]);
    expect(read(rejoin).cues).toEqual([cue]);
    expect(read(scene("attract"), { summary: true }).cues).toEqual(["winner"]);
    expect(read(scene("attract"), { summary: true }).cues).toEqual([]);
  }
});

test("charge release, persistent pushes, elf wind-up, swing and trolley speed follow live motion", () => {
  const read = timeline();
  const move = (progress: number, x: number, charge: number, windup: number, push = false) =>
    read(
      scene("aiming", progress, {
        trolleyX: x,
        swingZ: x,
        elf: { visible: true, windup, dir: "left" },
        players: [{ level: 1, breath: 1, charge, push: push ? "right" : null }],
      }),
    );
  move(0, 0, 0, 0);
  const slow = move(0.01, 0.01, 0.5, 0.4);
  expect(slow.motion).toMatchObject({ charge: 0.5, windup: 0.4 });
  const fast = move(0.02, 0.31, 0, 1);
  expect(fast.motion.motor!).toBeGreaterThan(slow.motion.motor!);
  expect(fast.motion.creak!).toBeGreaterThan(slow.motion.creak!);
  expect(fast.cues).toEqual(["shove", "push"]);
  expect(move(0.03, 0.31, 0, 1).cues).toEqual([]);
  expect(move(0.04, 0.31, 0, 0, true).cues).toEqual(["push"]);
  expect(move(0.05, 0.31, 0, 0, true).cues).toEqual([]);
  expect(move(0.01, 0.01, 0.5, 0.4).cues).toEqual([]);
  expect(move(0.02, 0.31, 0, 1).cues).toEqual([]);
});

test("countdown, misses, slips and risk have separate edges", () => {
  const read = timeline();
  read(scene("aiming"), { turn: "a", seconds: -3 });
  for (const seconds of [-2, -1, 5, 4]) {
    expect(read(scene("aiming"), { seconds }).cues).toEqual(["tick"]);
    expect(read(scene("aiming"), { seconds }).cues).toEqual([]);
  }
  expect(read(scene("aiming"), { seconds: 5 }).cues).toEqual([]);
  expect(read(scene("slipped")).cues).toEqual(["miss"]);
  read(scene("risking"), { turn: "b" });
  expect(read(scene("risking", 0.7)).motion.risk).toBeGreaterThan(0.7);
  expect(read(scene("slipped"), { miss: false }).cues).toEqual(["slip"]);
  expect(read(scene("coal")).cues).toEqual(["coal"]);
});

test("mic turns and all Scream-Off clients stay silent from the first live frame", () => {
  for (const mode of ["voice", "room"] as const) {
    for (const phase of ["aiming", "risking", "plunging"] as const) {
      expect(mixLevel(mode, { state: scene(phase), seconds: 3 })).toBe(0);
    }
    expect(mixLevel(mode, { state: scene("grabbing") })).toBe(quietGain);
    expect(mixLevel(mode, { state: scene("unwrapping") })).toBe(quietGain);
  }
  expect(mixLevel("room", { state: scene("aiming"), seconds: -2 })).toBe(quietGain);
  expect(mixLevel("solo", { state: scene("aiming") })).toBe(1);
});

test("the music wraps mid-ring without a sample discontinuity", () => {
  const { data } = music();
  expect(Math.abs(data.at(-1)! - data[0])).toBeLessThan(0.001);
  expect(data.slice(-480).some((x) => Math.abs(x) > 0.0001)).toBe(true);
});
