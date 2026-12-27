import { expect, test } from "vitest";
import { aim } from "./aim";
import {
  SLOTS,
  CHUTE,
  type Direction,
  type Control,
  type Input,
  type YellEvent,
} from "../shared/contract";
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
  expect(kicked.players[0].forceX).toBe(1);
  expect(kicked.trolleyX).toBeGreaterThan(1);
  expect(runToTick(kicked, 88, log).players[0].forceX).toBe(0);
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
  expect(runToTick(practice(), 144, log).players[0].forceX).toBeCloseTo(0.140625);
  expect(runToTick(practice(), 145, log).players[0].forceX).toBeCloseTo(0.140625);
  expect(runToTick(practice(), 145, [...log.slice(0, -2), log.at(-1)!]).players[0].forceX).toBe(0);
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
    ).players[0].forceX,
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
  expect(runToTick(lost, 74, log).players[0].forceX).toBe(1);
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
  expect(before.players[0].forceX).toBe(0.5);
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
  expect(kicked.players[0].forceX).toBe(0.7);
  expect(kicked.sabotageX).toBeCloseTo(0.8);
  const pushed = runToTick(kicked, 56, log);
  expect(pushed.players[0].forceX).toBe(0.7);
  expect(pushed.sabotageX).toBeCloseTo(0.8);
  expect(pushed.players.slice(1).reduce((sum, p) => sum + Math.abs(p.forceX), 0)).toBeCloseTo(0.8);
  expect(
    runToTick(
      room,
      56,
      log.filter((i) => i.player === 1),
    ).sabotageX,
  ).toBe(0.7);
  expect(
    runToTick(
      room,
      56,
      log.filter((i) => i.player === 3),
    ).sabotageX,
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
        [22, { kind: "word", word: "forward", yell: 1 }],
      ],
      2,
    ),
  ].sort(orderInputs);
  const expected = replay(round, log);
  expect(expected.tick).toBe(78);
  expect(expected.trolleyX).toBeGreaterThan(0);
  expect(expected.trolleyZ).toBeLessThan(0);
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

test("grip uses radial offset and combined speed, misses the chute and outside the grid", () => {
  const s = practice();
  expect(evaluateLanding(s)).toMatchObject({ slot: 7, grip: 0.9, landingX: 0, landingZ: 0 });
  expect(evaluateLanding({ ...s, trolleyX: -3.4 }).grip).toBe(0.75);
  const gold = { ...s, trolleyX: 3.4, trolleyZ: -2.1 };
  expect(rollCatch(gold, 0.549)).toBe(true);
  expect(rollCatch(gold, 0.55)).toBe(false);
  const moving = { ...s, trolleyX: 0.225, trolleyZ: -0.3, velocityX: 5, velocityZ: -12 };
  expect(evaluateLanding(moving).grip).toBeCloseTo(0.45);
  expect(evaluateLanding({ ...s, trolleyZ: 0.75, velocityZ: 26 }).grip).toBe(0.05);
  for (const [x, z] of [
    [0.55, 0.55],
    [0, -2.9],
    [4.2, 2.1],
    [-3.4, 2.1],
    [CHUTE.x, CHUTE.z],
  ]) {
    expect(evaluateLanding({ ...s, trolleyX: x, trolleyZ: z })).toMatchObject({
      slot: null,
      grip: 0,
    });
  }
  expect(evaluateLanding({ ...s, trolleyX: -2.9, trolleyZ: 1.8 }).nearest).toBe(5);
});

test("diagonal kicks and pushes share the key, player and team budgets", () => {
  const log = [0, 1, 2, 3]
    .flatMap((player) =>
      inputs(
        [
          [0, hold()],
          [54, right()],
          [54, end()],
          [55, hold(2)],
          [55, { kind: "word", word: player === 3 ? "forward" : "back", yell: 2 }],
        ],
        player,
        player < 2 ? "keys" : "voice",
      ),
    )
    .sort(orderInputs);
  const s = runToTick(initialState({ seed: 1, players: 4 }), 56, log);
  const magnitude = (p: (typeof s.players)[number]) => Math.hypot(p.forceX, p.forceZ);
  expect(magnitude(s.players[0])).toBeCloseTo(0.7);
  expect(s.players[0].forceZ).toBeGreaterThan(0);
  expect(s.players.slice(1).reduce((sum, p) => sum + magnitude(p), 0)).toBeCloseTo(0.8);
  expect(Math.hypot(s.sabotageX, s.sabotageZ)).toBeLessThan(0.8);
  expect(magnitude(runToTick(practice(), 56, log).players[0])).toBeCloseTo(1);
});

test("elf winds up then shoves and a seeded glowing box slides without an elf", () => {
  const solo = initialState({ seed: 42 });
  const windup = runToTick(solo, solo.elfAt - 15);
  expect(sceneFields(windup).elf.windup).toBeGreaterThan(0);
  expect(windup.trolleyX).toBe(0);
  const shoved = runToTick(windup, solo.elfAt + 8);
  expect(Math.hypot(shoved.swingX, shoved.swingZ)).toBeGreaterThan(0);
  expect(shoved).toEqual(runToTick(solo, solo.elfAt + 8));
  const choices = new Set(Array.from({ length: 24 }, (_, seed) => initialState({ seed }).elfDir));
  expect(choices).toEqual(new Set(directions));
  const risk = initialState({ seed: 42, mode: "risk" });
  const later = runToTick(risk, 175);
  expect(sceneFields(later).elf.visible).toBe(false);
  expect(later.trolleyX).toBe(0);
  expect(later.jackpotX).not.toBe(risk.jackpotX);
  expect(later.jackpotZ).toBe(0);
  expect(evaluateLanding({ ...risk, jackpotX: 4, trolleyX: 4.6 }).grip).toBe(0);
  expect(evaluateLanding({ ...later, trolleyX: later.jackpotX, trolleyZ: 1 }).grip).toBe(0);
  expect(evaluateLanding({ ...later, trolleyX: later.jackpotX }).grip).toBe(0.6);
  expect(replay({ seed: 42, mode: "risk" }, []).tick).toBe(480);
  expect(
    runToTick(
      later,
      300,
      inputs([
        [175, hold()],
        [175, grab()],
      ]),
    ).jackpotX,
  ).toBe(later.jackpotX);
});

const directions: Direction[] = ["left", "right", "forward", "back"];

test.each(directions)(
  "a full %s shove from every slot rebounds, even under sustained force",
  (word) => {
    const horizontal = word === "right" || word === "left";
    const sign = word === "right" || word === "back" ? 1 : -1;
    for (const { x, z } of SLOTS) {
      for (const held of [true, false]) {
        const events: [number, YellEvent][] = [
          [0, hold()],
          [30, hold()],
          [60, hold()],
          [75, { kind: "word", word, yell: 1 }],
        ];
        if (held) events.push([90, hold()], [120, hold()]);
        else events.push([75, end()]);
        const log = inputs(events, 0, held ? "voice" : "keys");
        const start = { ...practice(), trolleyX: x, trolleyZ: z };
        let s = start;
        let hit = false;
        while (s.tick < 190) {
          s = step(s, log);
          if ((horizontal ? s.bumperX : s.bumperZ) === sign) {
            hit = true;
            expect((horizontal ? s.velocityX : s.velocityZ) * sign).toBeLessThan(0);
            break;
          }
        }
        expect(hit).toBe(true);
        const final = runToTick(s, 360, log);
        expect((horizontal ? final.trolleyX : final.trolleyZ) * sign).toBeCloseTo(
          horizontal ? 1.76 : 0.26,
          1,
        );
        const { slot } = evaluateLanding(final);
        if (slot !== null) expect(SLOTS[slot].tier).not.toBe(3);
        expect(final).toEqual(runToTick(start, 360, log));
      }
    }
  },
);

test("every slot is reachable with aimed nudges, including diagonal rows", () => {
  for (const [i, { tier }] of SLOTS.entries()) {
    const log = aim(i).grab();
    const s = replay({ seed: i }, log);
    const landing = evaluateLanding(s);
    expect(landing.slot).toBe(i);
    expect(landing.grip).toBeGreaterThan([0, 0.8, 0.65, 0.48][tier]);
    const checkpoint = runToTick(initialState({ seed: i }), 33, log);
    expect(runToTick(checkpoint, 1200, log)).toEqual(s);
  }
});

test("full-force spam into each corner fares worse than aiming for gold", () => {
  for (const [slot, { x, z, tier }] of SLOTS.entries()) {
    if (tier !== 3) continue;
    const aimed = evaluateLanding(replay({ seed: 1 }, aim(slot).grab())).grip;
    const log = [0, 180, 360, 540, 720, 900].flatMap((start, yell) => {
      const word = yell % 2 ? (z < 0 ? "forward" : "back") : x < 0 ? "left" : "right";
      return inputs([
        [start, hold(yell)],
        [start + 30, hold(yell)],
        [start + 60, hold(yell)],
        [start + 75, { kind: "word", word, yell }],
        [start + 90, hold(yell)],
        [start + 120, hold(yell)],
        [start + 150, end(yell)],
      ]);
    });
    let spam = 0;
    for (let seed = 0; seed < 30; seed++) {
      let s = initialState({ seed });
      while (!s.grabbed) {
        s = step(s, log);
        const landing = evaluateLanding(s);
        if (landing.slot === slot) spam += landing.grip / 36000;
      }
    }
    expect(spam).toBeLessThan(aimed / 3);
  }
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
  expect(quiet.trolleyX).toBeGreaterThan(1);
  expect(loud.trolleyX).toBe(quiet.trolleyX);
  expect(loud.swingX).toBeGreaterThan(quiet.swingX);
  const targets = new Set();
  let s = sweep;
  while (s.tick < 300) {
    targets.add(evaluateLanding(s).slot);
    s = step(s);
  }
  for (const slot of [2, 6, 7, 8, 10]) expect(targets.has(slot)).toBe(true);
});
