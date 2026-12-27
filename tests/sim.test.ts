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

test("a pending word uses that yell's peak, even during a new yell, once only", () => {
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
  expect(runToTick(practice(), 144, log).players[0].forceX).toBeCloseTo(0.08);
  expect(runToTick(practice(), 145, log).players[0].forceX).toBeCloseTo(0.08);
  expect(runToTick(practice(), 145, [...log.slice(0, -2), log.at(-1)!]).players[0].forceX).toBe(0);
});

test("a sustained full-volume yell keeps accepting new words throughout the turn", () => {
  const events: [number, YellEvent][] = [];
  for (let pulse = 0; pulse < 39; pulse++) {
    const tick = pulse * 30;
    const word = pulse % 2 ? "left" : "right";
    events.push([tick, hold()], [tick, { kind: "word", word, yell: 1, pulse }]);
  }
  const log = inputs(events);
  let s = practice();
  for (let pulse = 0; pulse < 39; pulse++) {
    s = runToTick(s, pulse * 30 + 1, log);
    expect(s.players[0].held).toBe(true);
    expect(s.players[0].forceX).toBeCloseTo(pulse % 2 ? -0.325 : 0.325);
  }
  expect(s).toEqual(runToTick(practice(), s.tick, log));
});

test("a louder word builds more momentum and coasts farther after release", () => {
  function push(level: number) {
    const log = inputs([[0, hold(1, level)], [0, right()], [0, end()]]);
    return runToTick(practice(), 12, log);
  }
  const normal = push(0.6);
  const loud = push(1);
  expect(loud.velocityX).toBeGreaterThan(3 * normal.velocityX);
  expect(loud.trolleyX).toBeGreaterThan(3 * normal.trolleyX);
  const coast = runToTick(loud, 30);
  expect(coast.players[0].forceX).toBe(0);
  expect(coast.velocityX).toBeGreaterThan(0);
  expect(coast.trolleyX).toBeGreaterThan(loud.trolleyX);
  expect(runToTick(normal, 240).trolleyX).toBeCloseTo(0.875, 2);
  expect(runToTick(loud, 240).trolleyX).toBeCloseTo(2.73, 2);
});

test("rising vowel levels deliver the same total push as a peak known at recognition", () => {
  const log = inputs([[0, hold(1, 0.2)], [0, right()], [4, hold(1, 0.8)], [7, hold()]]);
  const checkpoint = runToTick(practice(), 5, log);
  const copy = structuredClone(checkpoint);
  const full = runToTick(practice(), 240, inputs([[0, hold()], [0, right()]]));
  expect(runToTick(checkpoint, 240, log).trolleyX).toBeCloseTo(full.trolleyX, 4);
  expect(checkpoint).toEqual(copy);
});

test("a soft repeat after a shout uses its own level, even in the same yell", () => {
  const log = inputs([
    [0, hold()],
    [0, right()],
    [16, hold(1, 0.4)],
    [17, { kind: "word", word: "right", yell: 1, pulse: 1 }],
  ]);
  const quiet = runToTick(practice(), 1, inputs([[0, hold(1, 0.4)], [0, right()]]));
  const repeat = runToTick(practice(), 18, log);
  expect(repeat.players[0].forceX).toBeCloseTo(quiet.players[0].forceX);
  expect(repeat.velocityX).toBeGreaterThan(runToTick(practice(), 18, log.slice(0, -1)).velocityX);
});

test("a repeat can push again immediately after the previous call hits the bumper", () => {
  const log = inputs([[0, hold()], [0, right()]]);
  const hit = runToTick({ ...practice(), trolleyX: 4.499 }, 1, log);
  expect(hit.bumperX).toBe(1);
  const coast = step(hit);
  const repeat = step(hit, inputs([[1, { kind: "word", word: "right", yell: 1, pulse: 1 }]]));
  expect(repeat.trolleyX).toBeGreaterThan(coast.trolleyX);
});

test("a lost yell times out after 1.2 seconds, ignores stale holds, and can still be recognised", () => {
  const log = inputs([
    [0, hold()],
    [72, hold()],
    [73, right()],
  ]);
  const lost = runToTick(practice(), 73, log);
  expect(lost.players[0].held).toBe(false);
  expect(runToTick(lost, 74, log).players[0].forceX).toBeCloseTo(0.325);
});

test("a held word coasts after its kick, ignores changed direction and permits a follow-up grab", () => {
  const log = inputs([
    [0, hold()],
    [20, right()],
    [21, { kind: "word", yell: 1, word: "left" }],
    [30, hold(1, 0.5)],
    [35, grab()],
  ]);
  const before = runToTick(practice(), 35, log);
  expect(before.players[0].forceX).toBe(0);
  expect(before.velocityX).toBeGreaterThan(0);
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
  ).toBeCloseTo(0.65);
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

test("contact, shell load and swing momentum determine the catch without a roll", () => {
  const s = practice();
  expect(evaluateLanding(s)).toMatchObject({ slot: 7, status: "caught", landingX: 0, landingZ: 0 });
  expect(evaluateLanding(s, SLOTS.map((_, index) => index !== 7))).toMatchObject({
    slot: null, status: "miss", grip: 0, slipAt: null,
  });
  const edge = evaluateLanding({ ...s, trolleyX: 0.6 });
  expect(edge.status).toBe("slipped");
  expect(edge.slipAt).toBeGreaterThan(1200);
  expect(evaluateLanding({...s, seed: 0xffffffff, trolleyX: 0.6})).toEqual(edge);
  expect(evaluateLanding({...s, velocityX: 24, trolleyX: -0.4})).toMatchObject({
    landingX: 0, slot: null, status: "miss",
  });
  const aimed = {...s, trolleyX: -0.6, trolleyZ: -2.1};
  expect(evaluateLanding(aimed).status).toBe("slipped");
  expect(evaluateLanding(aimed, SLOTS.map((_, i) => i === 2)).status).toBe("caught");
  expect(evaluateLanding({ ...s, trolleyZ: 0.75, velocityZ: 26 }).status).toBe("miss");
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
  expect(evaluateLanding({ ...later, trolleyX: later.jackpotX }).status).toBe("caught");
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
  "repeated %s calls or a charged key rebound from every slot",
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
        if (held) {
          for (let pulse = 1; pulse <= 5; pulse++)
            events.push([75 + 14 * pulse, { kind: "word", word, yell: 1, pulse }]);
        }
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
        const resting = (horizontal ? final.trolleyX : final.trolleyZ) * sign;
        if (held) {
          expect(resting).toBeGreaterThan(horizontal ? 2.7 : 1.2);
          expect(resting).toBeLessThan(horizontal ? 4.5 : 3);
        } else expect(resting).toBeCloseTo(horizontal ? 1.76 : 0.26, 1);
        expect(final).toEqual(runToTick(start, 360, log));
      }
    }
  },
);

test("every slot is reachable with aimed nudges, including diagonal rows", () => {
  for (const i of SLOTS.keys()) {
    const log = aim(i, { seed: i }).grab();
    const s = replay({ seed: i }, log);
    const landing = evaluateLanding(s);
    expect(landing.slot).toBe(i);
    expect(landing.status).toBe("caught");
    const checkpoint = runToTick(initialState({ seed: i }), 33, log);
    expect(runToTick(checkpoint, 1200, log)).toEqual(s);
  }
});

test("full-force spam into each corner fares worse than aiming for gold", () => {
  for (const [slot, { x, z, tier }] of SLOTS.entries()) {
    if (tier !== 3) continue;
    const aimed = evaluateLanding(replay({ seed: 1 }, aim(slot, { seed: 1 }).grab())).grip;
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
