import { expect, test } from "vitest";
import type { Phase, SceneState } from "../shared/contract";
import { clatter, SoundEvents, type Frame } from "../src/sound/events";
import { liveGain, mixLevel, quietGain } from "../src/sound/mixer";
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
    scene("unwrapping", 0.75, { prize: samples[1][0] }),
    scene("deciding"),
  ];
  const play = () =>
    flight.flatMap((state) =>
      [state, state, { ...state, progress: 0 }].flatMap((s) => read(s, { turn: "first" }).cues),
    );
  expect(play()).toEqual(["plunge", "land", "grab", "lift", "carry", "drop", "clatter", "gold"]);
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
        players: [{ level: 1, charge, push: push ? "right" : null }],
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
  expect(read(scene("coal")).cues).toEqual(["miss"]);
});

test("the game is quiet exactly while a mic listens", () => {
  for (const phase of ["aiming", "risking"] as const) {
    expect(mixLevel("voice", { state: scene(phase), seconds: 3 })).toBe(liveGain);
    expect(mixLevel("room", { state: scene(phase), seconds: 3 })).toBe(quietGain);
  }
  // In a race the others are still aiming while this player's Santa is busy.
  expect(mixLevel("room", { state: scene("plunging") })).toBe(quietGain);
  expect(mixLevel("voice", { state: scene("plunging") })).toBe(1);
  for (const phase of ["grabbing", "lifting", "slipped", "unwrapping"] as const) {
    expect(mixLevel("voice", { state: scene(phase) })).toBe(1);
    expect(mixLevel("room", { state: scene(phase) })).toBe(quietGain);
  }
  expect(mixLevel("solo", { state: scene("aiming") })).toBe(1);
});

test("each bounce at a side knocks once, as hard as it looks and on its own side", () => {
  const read = timeline();
  const at = (progress: number, knock: SceneState["knock"]) => read(scene("aiming", progress, { knock })).strikes;
  expect(at(0, { count: 0, speed: 0, x: 0, z: 0, on: "glass" })).toEqual([]);
  const soft = { count: 1, speed: 2.2, x: -1, z: 0, on: "glass" } as const;
  expect(at(0.1, soft)).toEqual([{ cue: "glass", power: 0.2, side: -1 }]);
  expect(at(0.11, soft)).toEqual([]);
  expect(at(0.2, { count: 2, speed: 40, x: 0, z: 1, on: "rail" })).toEqual([{ cue: "rail", power: 1, side: 0 }]);
  expect(at(0.1, soft)).toEqual([]);
  // A new turn starts counting again.
  expect(read(scene("aiming", 0, { knock: { ...soft, count: 0 } }), { turn: "next" }).strikes).toEqual([]);
  expect(read(scene("aiming", 0.1, { knock: soft })).strikes).toHaveLength(1);
});

test("the swing whooshes with his speed, and a still rope is silent", () => {
  const read = timeline();
  const at = (progress: number, swingX: number) => read(scene("aiming", progress, { swingX })).motion;
  at(0, 0.2);
  expect(at(0.1, 0.2).swing).toBe(0);
  const slow = at(0.2, 0.205).swing!;
  const fast = at(0.3, 0.25).swing!;
  expect(slow).toBeGreaterThan(0);
  expect(fast).toBeGreaterThan(slow * 3);
});

test("rain sounds only the strongest landing in a frame and ignores impacts with Santa", () => {
  const bump = { index: 1, x: 0, y: 9, z: 0, power: 1, on: "santa" } as const;
  const floor = { index: 2, x: 5, y: 1.2, z: 3, power: 0.6, on: "velvet" } as const;
  const pile = { index: 3, x: -4.5, y: 3, z: 0, power: 0.8, on: "ball" } as const;
  expect(clatter([bump])).toEqual([]);
  expect(clatter([bump, floor])).toEqual([{ cue: "thud", power: 0.6, side: 1 }]);
  expect(clatter([floor, bump, pile, floor])).toEqual([{ cue: "clack", power: 0.8, side: -1 }]);
});

test("the music wraps mid-ring without a sample discontinuity", () => {
  const { data } = music();
  expect(Math.abs(data.at(-1)! - data[0])).toBeLessThan(0.001);
  expect(data.slice(-480).some((x) => Math.abs(x) > 0.0001)).toBe(true);
});
