import { expect, test } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { SLOTS, type Input } from "../shared/contract";
import {
  award,
  BUCKETS,
  DISPLAY_MS,
  FLIGHT_MS,
  pack,
  resolveRoom,
  roomRound,
  unpack,
} from "../shared/room";
import { initialState, orderInputs, runToTick } from "../shared/sim";
import { RoomClock, type RoomTurn } from "../src/game/roomClock";

const turn: RoomTurn = {
  startsAt: 1000,
  seed: 5,
  id: "fixture" as Id<"turns">,
  tick: null,
  order: [2, 0, 1],
  filled: SLOTS.map(() => true),
  outcome: null,
  result: null,
};
const loaded = (seat = 2) => {
  const clock = new RoomClock(turn, seat);
  for (let i = 0; i < BUCKETS; i++) clock.receive(i, []);
  return clock;
};

function shove(player: number, tick: number, word: "left" | "right", level = 1): Input[] {
  const base = { player, control: "keys" as const, yell: 1 };
  return [
    { ...base, tick: tick - 30, seq: 1, kind: "hold", level },
    { ...base, tick, seq: 2, kind: "word", word },
    { ...base, tick, seq: 3, kind: "end" },
  ];
}

test("miss awards only applied force over the final five seconds, splitting ties", () => {
  const score = (inputs: Input[]) => award(resolveRoom(5, 3, inputs, 1), null).points;
  const a = shove(1, 660, "right");
  const b = shove(2, 660, "left");
  expect(score([...a, ...b])).toEqual([0, 625, 625]);
  expect(score([...a, ...shove(2, 660, "left", 0.3)])[1]).toBeGreaterThan(0);
  expect(score(shove(1, 588, "right"))).toEqual([0, 0, 0]);
  expect(score(shove(1, 589, "right"))[1]).toBeGreaterThan(0);
  expect(score([])).toEqual([0, 0, 0]);
  const caught = award(resolveRoom(5, 3, [...a, ...b], 0), {
    name: "Fixture",
    cents: 450,
    shape: "mug",
    color: "#40801b",
  });
  expect(caught.points).toEqual([450, 0, 0]);
});

test("local charge predicts immediately, movement waits for the server and the 150 ms buffer", () => {
  const clock = loaded(0);
  const hold = clock.predict({ kind: "hold", level: 0.8, yell: 1 }, "voice", 1000)!;
  const key = clock.predict({ kind: "hold", level: 1, yell: 1 }, "keys", 1250)!;
  expect(hold.event.yell).not.toBe(key.event.yell);
  clock.frame(1100);
  expect(clock.getState().players).toHaveLength(3);
  expect(clock.getState().players[1].level).toBe(0.8);
  expect(clock.getState().players[0].level).toBe(0);
  clock.reject(hold.seq);
  clock.frame(1120);
  expect(clock.getState().players[1].level).toBe(0);
  expect(clock.predict({ kind: "word", word: "grab", yell: 1 }, "keys", 1300)).toBeUndefined();
  const rows = shove(1, 30, "right").map(pack);
  clock.receive(0, rows);
  clock.frame(1650);
  expect(clock.getState().trolleyX).toBe(0);
  clock.frame(1670);
  expect(clock.getState().trolleyX).toBeGreaterThan(0);
});

test("late buckets rewind, deduplicate and ease; reloading resumes the same sequence and yell", () => {
  const clock = loaded(0);
  const early = shove(1, 90, "right");
  const late = shove(2, 155, "left");
  const log = [...early, ...late].sort(orderInputs);
  expect(log.map(pack).map(unpack)).toEqual(log);
  const time = turn.startsAt + DISPLAY_MS + 3000;
  clock.receive(1, late.map(pack));
  clock.frame(time);
  const before = clock.getState();
  clock.receive(0, early.map(pack));
  clock.receive(1, late.map(pack));
  clock.frame(time);
  expect(clock.log).toEqual(log);
  expect(clock.state).toEqual(runToTick(initialState(roomRound(turn.seed, 3)), 180, log));
  expect(clock.getState().trolleyX).toBeCloseTo(before.trolleyX);
  for (let i = 1; i <= 70; i++) clock.frame(time + 16 * i);
  expect(clock.getState().trolleyX).toBeCloseTo(clock.state.trolleyX);
  const fresh = new RoomClock(turn, 0);
  for (let i = BUCKETS - 1; i > 0; i--) fresh.receive(i, i === 1 ? late.map(pack) : []);
  expect(fresh.ready).toBe(false);
  fresh.receive(0, early.map(pack));
  fresh.frame(time + 16 * 70);
  expect(fresh.state).toEqual(clock.state);
  expect(fresh.predict({ kind: "hold", yell: 1, level: 1 }, "keys", time + 1200)).toMatchObject({
    seq: 4,
    event: { yell: 2 },
  });
});

test("a late grab stops the display at the exact replay tick and only unwrap shows the toy", () => {
  const log: Input[] = [
    { player: 0, seq: 1, tick: 100, kind: "hold", level: 1, yell: 2, control: "keys" },
    { player: 0, seq: 2, tick: 101, kind: "word", word: "grab", yell: 2, control: "keys" },
  ];
  const clock = loaded();
  clock.frame(4000);
  const prize = { name: "Fixture", cents: 10, shape: "box" as const, color: "#998877" };
  const result = award(resolveRoom(5, 3, log, 0.1), prize);
  clock.turn = { ...turn, outcome: "caught", tick: 102, result };
  clock.receive(0, log.map(pack));
  const drop = turn.startsAt + DISPLAY_MS + 1700;
  clock.frame(drop + 1500);
  expect(clock.state.tick).toBe(102);
  expect(clock.getState()).toMatchObject({ holding: true, targetSlot: 7, prize: null });
  clock.frame(drop + FLIGHT_MS);
  expect(clock.getState()).toMatchObject({ phase: "unwrapping", holding: false, prize });
});

test("early server settlement cannot remove the wrapping before the display reaches the grab", () => {
  const clock = loaded();
  clock.turn = {
    ...turn,
    tick: 12,
    outcome: "caught",
    filled: turn.filled.map((_, i) => i !== 7),
  };
  clock.frame(turn.startsAt + 225);
  expect(clock.getState().slots[7].filled).toBe(true);
  clock.frame(turn.startsAt + 1300);
  expect(clock.getState().slots[7].filled).toBe(false);
  expect(clock.getState().prize).toBeNull();
});

test("two fast ticks in a frame and a skipped frame ease without changing the replay", () => {
  const clock = loaded();
  const log: Input[] = [
    { player: 0, seq: 1, tick: 0, kind: "hold", level: 1, yell: 1, control: "voice" },
    { player: 0, seq: 2, tick: 71, kind: "word", word: "right", yell: 1, control: "voice" },
  ];
  clock.receive(0, log.map(pack));
  let prior = 0;
  for (const elapsed of [1200, 1220, 1260, 1300, 1360, 1376, 1394, 1410, 1426]) {
    clock.frame(turn.startsAt + DISPLAY_MS + elapsed);
    const x = clock.getState().trolleyX;
    expect(Math.abs(x - prior)).toBeLessThan(0.85);
    prior = x;
  }
  expect(clock.state).toEqual(runToTick(initialState(roomRound(turn.seed, 3)), 85, log));
});
