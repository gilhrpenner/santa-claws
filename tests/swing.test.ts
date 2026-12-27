import { expect, test } from "vitest";
import { listen } from "../src/voice/words";
import type { Direction, Input } from "../shared/contract";
import { initialState, replay, step, type SimState } from "../shared/sim";
import { GLASS, ROPE, swingStep, type Bob } from "../shared/swing";

const events = (word: Direction, level: number, hold = 24, control: Input["control"] = "voice"): Input[] => [
  { tick: 0, player: 0, seq: 0, control, yell: 1, kind: "hold", level },
  { tick: hold, player: 0, seq: 1, control, yell: 1, kind: "word", word },
  { tick: hold, player: 0, seq: 2, control, yell: 1, kind: "end" },
];

/** Every tick of one shove from the middle, long enough for him to come to rest. */
function shove(word: Direction, level: number, hold?: number, ticks = 700) {
  const log = events(word, level, hold);
  const states: SimState[] = [];
  let s = initialState({ seed: 3, mode: "practice" });
  s.limit = ticks;
  for (let i = 0; i < ticks; i++) states.push(structuredClone((s = step(s, log))));
  return states;
}

test("spoken front moves toward the glass and back moves toward the rear", () => {
  for (const [call, sign] of [["front", 1], ["back", -1]] as const) {
    const [word] = listen(call).commands;
    if (!word || word === "grab") throw new Error("Expected a direction");
    const path = shove(word, 0.6);
    expect(path.at(-1)!.trolleyZ * sign).toBeGreaterThan(0);
    expect(path.at(-1)!.trolleyX).toBe(0);
  }
});

test("a stronger voice swings him further, in every direction", () => {
  for (const [word, axis] of [["left", "swingX"], ["right", "swingX"], ["forward", "swingZ"], ["back", "swingZ"]] as const) {
    const reach = [0.2, 0.4, 0.6, 0.8, 1].map((level) => Math.max(...shove(word, level).map((s) => Math.abs(s[axis]))));
    for (let i = 1; i < reach.length; i++) expect(reach[i], word).toBeGreaterThan(reach[i - 1] * 1.15);
    expect(reach[4]).toBeGreaterThan(reach[0] * 4);
  }
});

test("one loud call can swing past the outer seats along either rail", () => {
  const across = shove("right", 1, 24, 150);
  const deep = shove("back", 1, 24, 150);
  expect(Math.max(...across.map(s => s.trolleyX + ROPE * s.swingX))).toBeGreaterThan(3.5);
  expect(Math.max(...deep.map(s => s.trolleyZ + ROPE * s.swingZ))).toBeGreaterThan(2.3);
  // The return arc is still visible after the motor has stopped pushing.
  expect(Math.max(...across.slice(72).map(s => Math.abs(s.swingX) * ROPE))).toBeGreaterThan(0.9);
});

test("he keeps swinging after the shove, a little less each time, until he hangs still", () => {
  const states = shove("right", 0.6);
  const turns = states.flatMap((s, i) => {
    const next = states[i + 1];
    return next && s.angularVelocityX * next.angularVelocityX < 0 ? [Math.abs(s.swingX)] : [];
  });
  const visible = turns.filter((swing) => swing > 0.004);
  expect(visible.length).toBeGreaterThan(5);
  // After the first lurch, each extreme is lower than the last.
  for (let i = 2; i < visible.length; i++) expect(visible[i]).toBeLessThan(visible[i - 1]);
  expect(Math.abs(states.at(-1)!.swingX)).toBeLessThan(0.002);
  expect(Math.abs(states.at(-1)!.angularVelocityX)).toBeLessThan(0.005);
});

test("he bounces off the glass, loses speed there and never goes through it", () => {
  let knocks = 0;
  for (const word of ["left", "right", "forward", "back"] as const) {
    const loud = 1;
    let s = initialState({ seed: 3, mode: "practice" });
    const log = [
      ...events(word, loud, 45),
      ...events(word, loud, 45).map((e) => ({ ...e, tick: e.tick + 60, yell: 2, seq: e.seq + 3 })),
    ];
    let seen = 0;
    for (let i = 0; i < 420; i++) {
      const before = s;
      s = step(s, log);
      expect(Math.abs(s.trolleyX + s.swingX * ROPE)).toBeLessThanOrEqual(GLASS.x + 1e-9);
      expect(Math.abs(s.trolleyZ + s.swingZ * ROPE)).toBeLessThanOrEqual(GLASS.z + 1e-9);
      if (s.knock.count === before.knock.count) continue;
      if (s.knock.on === "rail") continue;
      seen++;
      const side = word === "left" || word === "right" ? s.knock.x : s.knock.z;
      expect(side).toBe(word === "left" || word === "forward" ? -1 : 1);
      expect(s.knock.speed).toBeGreaterThan(1.2);
      // Heading back into the machine.
      const out = word === "left" || word === "right"
        ? s.velocityX + s.angularVelocityX * ROPE : s.velocityZ + s.angularVelocityZ * ROPE;
      expect(out * side).toBeLessThan(0);
      expect(Math.abs(out)).toBeLessThan(s.knock.speed);
    }
    expect(seen, word).toBeGreaterThan(0);
    knocks += seen;
  }
  expect(knocks).toBeLessThan(24);
});

test.each(["left", "right", "forward", "back"] as const)("each %s call adds a bounded push, even with a late endpoint", (word) => {
  const horizontal = word === "left" || word === "right";
  const sign = word === "left" || word === "forward" ? -1 : 1;
  function travel(count: number, level: number, hold: number) {
    const log: Input[] = events(word, level, hold).filter(e => e.kind !== "word");
    for (let pulse = 0; pulse < count; pulse++)
      log.push({ tick: 8 + pulse * 16, player: 0, seq: 3 + pulse, control: "voice", yell: 1, kind: "word", word, pulse });
    log.sort((a,b) => a.tick - b.tick);
    let s = initialState({ seed: 3, mode: "practice" });
    while (s.tick < 240) s = step(s, log);
    return sign * (horizontal ? s.trolleyX / 4.5 : s.trolleyZ / 3);
  }
  expect(travel(1, 1, 72)).toBeCloseTo(travel(1, 1, 10), 4);
  expect(travel(2, 1, 72)).toBeLessThan(0.95);
  expect(travel(2, 0.6, 72)).toBeCloseTo(0.39, 2);
  expect(travel(4, 0.6, 72)).toBeCloseTo(0.78, 2);
});

test("leaning on the glass comes to rest without a rattle", () => {
  const bob: Bob = { swing: 0.6, turn: 3 };
  let knocks = 0;
  for (let i = 0; i < 600; i++) if (swingStep(bob, 3, 0, 0, GLASS.x, 1 / 60) > 1.2) knocks++;
  expect(knocks).toBeGreaterThan(0);
  expect(knocks).toBeLessThan(5);
  expect(Math.abs(bob.swing)).toBeLessThan(0.01);
});

test("a replay swings and bounces to the same bit", () => {
  const log = [...events("right", 1, 60), ...events("forward", 0.8, 30).map((e) => ({ ...e, tick: e.tick + 80, yell: 2, seq: e.seq + 3 }))];
  const live = log.reduce((s, _, i) => {
    while (s.tick < (i + 1) * 60) s = step(s, log);
    return s;
  }, initialState({ seed: 9, pile: 77 }));
  let again = initialState({ seed: 9, pile: 77 });
  while (again.tick < live.tick) again = step(again, log);
  expect(again).toEqual(live);
  expect(replay({ seed: 9, pile: 77 }, log).knock).toEqual(replay({ seed: 9, pile: 77 }, log).knock);
});
