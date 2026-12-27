import { expect, test } from "vitest";
import { CHUTE, SLOTS, type Prize } from "../shared/contract";
import { fullPile } from "../shared/pile";
import {
  firstStart,
  nextStart,
  RACE_CYCLE_MS,
  RACE_TICKS,
  raceFlight,
  raceState,
  rankRace,
  replayAttempt,
} from "../shared/race";
import { evaluateAttempt, runToTick } from "../shared/sim";
import { drive } from "./raceAim";

const prizes = (...cents: number[]) =>
  cents.map((c, slot) => ({ slot, prize: { cents: c } as Prize }));

test("most balls wins, value breaks ties and exact ties share", () => {
  const rank = (...hauls: number[][]) =>
    rankRace(hauls.map((h, seat) => ({ seat, prizes: prizes(...h) }))).map((r) => [
      r.seat, r.balls, r.cents, r.rank, r.winner,
    ]);
  expect(rank([90_000], [100, 100], [300, 50])).toEqual([
    [2, 2, 350, 1, true],
    [1, 2, 200, 2, false],
    [0, 1, 90_000, 3, false],
  ]);
  expect(rank([100, 200], [], [150, 150])).toEqual([
    [0, 2, 300, 1, true],
    [2, 2, 300, 1, true],
    [1, 0, 0, 3, false],
  ]);
  expect(rank([], []).every(([, , , place, winner]) => place === 1 && !winner)).toBe(true);
});

test("every ball can be caught from the chute, on any filling", () => {
  const start = { tick: 500, x: CHUTE.x, z: CHUTE.z };
  for (const pile of [undefined, 77])
    for (const slot of SLOTS.keys()) {
      const state = replayAttempt(start, drive(start, slot, pile), pile)!;
      expect(evaluateAttempt(state, fullPile)).toMatchObject({ status: "caught", slot });
    }
});

test("a blind grab at the whistle rarely catches, on any filling", () => {
  let caught = 0;
  for (let n = 0; n < 400; n++) {
    const pile = Math.imul(n * 2 + 1, 0x9e3779b1) >>> 0;
    const state = runToTick(raceState(firstStart(pile), pile), 1);
    if (evaluateAttempt(state, fullPile).status === "caught") caught++;
  }
  expect(caught / 400).toBeLessThan(0.2);
});

test("the tail of a yell from the last flight is ignored, not fatal", () => {
  const log = drive(firstStart(77), 6, 77);
  const at = { player: 0, tick: 0, yell: 0, control: "voice" } as const;
  const late = [
    { ...at, seq: 0, kind: "word", word: "right" } as const,
    { ...at, seq: 1, kind: "end" } as const,
    ...log.map((i) => ({ ...i, seq: i.seq + 2 })),
  ];
  expect(replayAttempt(firstStart(77), late, 77)).toEqual(replayAttempt(firstStart(77), log, 77));
});

test("time running out never grabs by itself", () => {
  expect(runToTick(raceState(firstStart()), RACE_TICKS + 60).grabbed).toBe(false);
});

test("a catch restarts at the chute, anything else where he dived", () => {
  const at = { trolleyX: 1, trolleyZ: -1 };
  expect(nextStart({ tick: 60, outcome: "caught" }, at)).toEqual({ tick: 180, ...CHUTE });
  for (const outcome of ["slipped", "miss"] as const)
    expect(nextStart({ tick: 60, outcome }, at)).toEqual({ tick: 180, x: 1, z: -1 });
});

test("the whole flight fits in the cycle and never unwraps", () => {
  expect(raceFlight(0, "caught").phase).toBe("plunging");
  for (const ms of [RACE_CYCLE_MS - 1, RACE_CYCLE_MS, 9999])
    expect(raceFlight(ms, "caught").phase).toBe("dropping");
  expect(raceFlight(RACE_CYCLE_MS, "miss").phase).toBe("slipped");
});
