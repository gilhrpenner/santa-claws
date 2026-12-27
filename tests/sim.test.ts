import { expect, test } from "vitest";
import { SLOT_X, type Control, type Input, type YellEvent } from "../shared/contract";
import {
  initialState,
  runToTick,
  orderInputs,
  replay,
  step,
  evaluateLanding,
  rollCatch,
  sceneFields,
} from "../shared/sim";

function inputs(events: [number, YellEvent][], player = 0, control: Control = "voice"): Input[] {
  return events.map(([tick, event], seq) => ({ ...event, tick, player, control, seq }));
}

const hold = (yell = 1, level = 1): YellEvent => ({ kind: "hold", yell, level });
const end = (yell = 1): YellEvent => ({ kind: "end", yell });
const right = (yell = 1): YellEvent => ({ kind: "word", word: "right", yell });
const grab = (yell = 1): YellEvent => ({ kind: "word", word: "grab", yell });
const practice = () => initialState({ seed: 1, mode: "practice" });

test("a held key charges in place, then kicks for exactly twelve ticks on release", () => {
  const start = practice();
  const log = inputs(
    [
      [0, hold()],
      [30, hold()],
      [75, right()],
      [75, end()],
    ],
    0,
    "keys",
  );
  const charged = runToTick(start, 75, log);
  expect(charged.trolleyX).toBe(0);
  expect(charged.players[0].charge).toBe(1);
  const kicked = runToTick(charged, 87, log);
  expect(kicked.players[0].force).toBe(1);
  expect(kicked.trolleyX).toBeGreaterThan(1);
  expect(runToTick(kicked, 88, log).players[0].force).toBe(0);
  expect(start).toEqual(practice());
});

test("a pending word uses that yell's peak and charge, even during a new yell, once only", () => {
  const log = inputs([
    [0, hold(1, 0.5)],
    [27, hold(1, 0.25)],
    [54, end()],
    [55, hold(2)],
    [56, hold(1)],
    [57, end(1)],
    [143, right()],
    [144, right()],
  ]);
  expect(runToTick(practice(), 144, log).players[0].force).toBeCloseTo(0.140625);
  expect(runToTick(practice(), 145, log).players[0].force).toBeCloseTo(0.140625);
  expect(runToTick(practice(), 145, [...log.slice(0, -2), log.at(-1)!]).players[0].force).toBe(0);
});

test("steady holds drain breath even without a word, and exhaustion saves the charge", () => {
  const log = inputs([0, 30, 60, 90, 120, 150].map((tick) => [tick, hold()]));
  const tired = runToTick(practice(), 150, log);
  expect(tired.players[0].breath).toBe(0);
  expect(tired.players[0].held).toBe(false);
  expect(
    runToTick(
      tired,
      151,
      inputs([
        [150, hold()],
        [150, right()],
      ]),
    ).players[0].force,
  ).toBe(1);
  expect(runToTick(tired, 390, log).players[0].breath).toBe(1);
  expect(runToTick(practice(), 60, inputs([[0, hold(1, 0.5)]])).players[0].breath).toBeCloseTo(0.9);
});

test("a lost yell times out after 1.2 seconds, ignores stale holds, and can still be recognised", () => {
  const log = inputs([
    [0, hold()],
    [72, hold()],
    [73, right()],
  ]);
  const lost = runToTick(practice(), 73, log);
  expect(lost.players[0].held).toBe(false);
  expect(lost.players[0].breath).toBeGreaterThan(0.52);
  expect(runToTick(lost, 74, log).players[0].force).toBe(1);
});

test("a held word pushes after its kick, ignores changed direction and permits a follow-up grab", () => {
  const log = inputs([
    [0, hold()],
    [20, right()],
    [21, { kind: "word", yell: 1, word: "left" }],
    [30, hold(1, 0.5)],
    [35, grab()],
  ]);
  const before = runToTick(practice(), 35, log);
  expect(before.players[0].force).toBe(0.5);
  const after = runToTick(before, 900, log);
  expect(after.grabbed).toBe(true);
  expect(after.tick).toBe(36);
  expect(after.trolleyX).toBe(before.trolleyX);
});

test("in rooms, keys including their kicks top out at 70%, and all sabotage shares 80%", () => {
  const room = initialState({ seed: 7, players: 4 });
  const log = [0, 1, 2, 3]
    .flatMap((player) =>
      inputs(
        [
          [0, hold()],
          [54, right()],
          [54, end()],
          [55, hold(2)],
          [55, right(2)],
        ],
        player,
        player < 2 ? "keys" : "voice",
      ),
    )
    .sort(orderInputs);
  const kicked = runToTick(room, 55, log);
  expect(kicked.players[0].force).toBe(0.7);
  expect(kicked.sabotage).toBeCloseTo(0.8);
  const pushed = runToTick(kicked, 56, log);
  expect(pushed.players[0].force).toBe(0.7);
  expect(pushed.sabotage).toBeCloseTo(0.8);
  expect(pushed.players.slice(1).reduce((sum, p) => sum + Math.abs(p.force), 0)).toBeCloseTo(0.8);
  expect(
    runToTick(
      room,
      56,
      log.filter((i) => i.player === 1),
    ).sabotage,
  ).toBe(0.7);
  expect(
    runToTick(
      room,
      56,
      log.filter((i) => i.player === 3),
    ).sabotage,
  ).toBe(0.8);
});

test("arrival order, stepping and rewind all converge, only the pilot can grab", () => {
  const round = { seed: 98, players: 3 } as const;
  const log = [
    ...inputs([
      [0, hold()],
      [25, right()],
      [25, end()],
      [77, hold(2)],
      [77, grab(2)],
    ]),
    ...inputs(
      [
        [15, hold()],
        [15, grab()],
        [18, end()],
      ],
      1,
    ),
    ...inputs(
      [
        [8, hold()],
        [15, end()],
        [22, right()],
      ],
      2,
    ),
  ].sort(orderInputs);
  const expected = replay(round, log);
  expect(expected.tick).toBe(78);
  expect(replay(round, [...log].reverse())).toEqual(expected);
  const checkpoint = runToTick(initialState(round), 17, log);
  const copy = structuredClone(checkpoint);
  expect(runToTick(checkpoint, 900, log)).toEqual(expected);
  expect(checkpoint).toEqual(copy);
  let s = initialState(round);
  for (let i = 0; i < 85; i++)
    s = step(
      s,
      log.filter((e) => e.tick === i),
    );
  expect(s).toEqual(expected);
});

test.each([5, 8, 15, 20] as const)("auto-grab at %i seconds", (seconds) => {
  const s = replay({ seed: 5, seconds }, []);
  expect(s.grabbed).toBe(true);
  expect(s.tick).toBe(seconds * 60);
});

test("tier grip includes offset and speed, has a floor and misses beyond half a slot", () => {
  const s = practice();
  expect(evaluateLanding(s)).toMatchObject({ slot: 3, grip: 0.9, landingX: 0 });
  expect(evaluateLanding({ ...s, trolleyX: -3 }).grip).toBe(0.75);
  const gold = { ...s, trolleyX: 4.5 };
  expect(rollCatch(gold, 0.549)).toBe(true);
  expect(rollCatch(gold, 0.55)).toBe(false);
  expect(evaluateLanding({ ...s, trolleyX: 0.375, velocity: 13 }).grip).toBeCloseTo(0.45);
  expect(evaluateLanding({ ...s, trolleyX: 5.25, velocity: 26 }).grip).toBe(0.05);
  expect(evaluateLanding({ ...s, trolleyX: 5.251 })).toMatchObject({ slot: null, grip: 0 });
});

test("elf winds up then shoves and a seeded glowing box slides without an elf", () => {
  const solo = initialState({ seed: 42 });
  const windup = runToTick(solo, solo.elfAt - 15);
  expect(sceneFields(windup).elf.windup).toBeGreaterThan(0);
  expect(windup.trolleyX).toBe(0);
  const shoved = runToTick(windup, solo.elfAt + 8);
  expect(Math.abs(shoved.swing)).toBeGreaterThan(0);
  expect(shoved).toEqual(runToTick(solo, solo.elfAt + 8));
  const risk = initialState({ seed: 42, mode: "risk" });
  const later = runToTick(risk, 200);
  expect(sceneFields(later).elf.visible).toBe(false);
  expect(later.trolleyX).toBe(0);
  expect(later.jackpotX).not.toBe(risk.jackpotX);
  expect(evaluateLanding({ ...later, trolleyX: later.jackpotX }).grip).toBe(0.6);
  expect(replay({ seed: 42, mode: "risk" }, []).tick).toBe(480);
  expect(
    runToTick(
      later,
      300,
      inputs([
        [200, hold()],
        [200, grab()],
      ]),
    ).jackpotX,
  ).toBe(later.jackpotX);
});

test("a full kick coasts back two slots and a sustained scream cannot pin Santa by gold", () => {
  const release = inputs([
    [0, hold()],
    [30, hold()],
    [75, right()],
    [75, end()],
  ]);
  const held = inputs([
    [0, hold()],
    [30, hold()],
    [60, right()],
    [90, hold()],
    [120, hold()],
  ]);
  for (const log of [release, held]) {
    const settled = runToTick(practice(), 300, log);
    expect(settled.trolleyX).toBeGreaterThan(2.5);
    expect(settled.trolleyX).toBeLessThan(3.5);
  }
});

test("all seven slots are aimable with a short hold, full-force spam fares worse on gold", () => {
  let aimed = 0;
  let spam = 0;
  for (let slot = 0; slot < 7; slot++) {
    const ticks = [26, 17, 9, 0, 9, 17, 26][slot];
    const word = slot < 3 ? "left" : "right";
    const log = inputs(
      [
        [0, hold()],
        [ticks, { kind: "word", word, yell: 1 }],
        [ticks, end()],
      ],
      0,
      "keys",
    );
    const landing = evaluateLanding(runToTick(practice(), ticks + 70, log));
    expect(landing.slot).toBe(slot);
    expect(landing.grip).toBeGreaterThan(slot === 0 || slot === 6 ? 0.5 : 0.68);
    if (slot === 0 || slot === 6) aimed += landing.grip / 2;
  }
  // Sample every possible grab tick while repeatedly screaming right.
  const log = [0, 180, 360, 540, 720, 900].flatMap((start, i) =>
    inputs([
      [start, hold(i)],
      [start + 30, hold(i)],
      [start + 60, hold(i)],
      [start + 75, right(i)],
      [start + 90, hold(i)],
      [start + 120, hold(i)],
      [start + 150, end(i)],
    ]),
  );
  for (let seed = 0; seed < 30; seed++) {
    let s = initialState({ seed });
    for (let t = 0; t < 1200; t++) {
      s = step(
        s,
        log.filter((i) => i.tick === t),
      );
      const landing = evaluateLanding(s);
      if (landing.slot === 6) spam += landing.grip / 36000;
    }
  }
  expect(spam).toBeLessThan(aimed / 3);
});

test("pilot follow-up grab may arrive on the grab-only endpoint after the yell ends", () => {
  const log = inputs([
    [0, hold()],
    [30, right()],
    [40, end()],
    [50, grab()],
  ]);
  expect(replay({ seed: 1 }, log).tick).toBe(51);
  expect(
    replay(
      { seed: 1 },
      inputs([
        [0, hold()],
        [30, end()],
        [35, right()],
        [50, grab()],
      ]),
    ).tick,
  ).toBe(51);
  expect(
    replay(
      { seed: 1 },
      inputs([
        [0, hold()],
        [30, right()],
        [40, end()],
        [130, grab()],
      ]),
    ).tick,
  ).toBe(1200);
});

test("sweep is automatic and reacts to volume without requiring a direction", () => {
  const sweep = initialState({ seed: 9, mode: "sweep" });
  const quiet = runToTick(sweep, 50);
  const loud = runToTick(sweep, 50, inputs([[0, hold()]]));
  expect(quiet.trolleyX).toBeGreaterThan(3);
  expect(loud.trolleyX).toBe(quiet.trolleyX);
  expect(loud.swing).toBeGreaterThan(quiet.swing);
});

test("a maximum shove from every slot rebounds away from gold in either direction", () => {
  for (const trolleyX of SLOT_X) {
    for (const word of ["left", "right"] as const) {
      const log = inputs(
        [
          [0, hold()],
          [30, hold()],
          [60, hold()],
          [75, { kind: "word", word, yell: 1 }],
          [75, end()],
        ],
        0,
        "keys",
      );
      const final = runToTick({ ...practice(), trolleyX }, 360, log);
      expect(evaluateLanding(final).slot).toBe(word === "right" ? 5 : 1);
    }
  }
});
