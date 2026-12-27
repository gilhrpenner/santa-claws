import { expect, test } from "vitest";
import { RAIL_HALF_DEPTH, RAIL_HALF_WIDTH, SLOTS } from "../shared/contract";
import { pileFor } from "../shared/pile";
import { evaluateLanding, initialState, orderInputs, replay, runToTick, sceneFields } from "../shared/sim";
import { firstStart, raceState } from "../shared/race";
import { RoundClock } from "../src/game/clock";
import { aim } from "./aim";
import { grab } from "./soloFixture";

const seeds = (n: number, salt: number) =>
  Array.from({ length: n }, (_, i) => Math.imul(i * 2 + salt, 0x9e3779b1) >>> 0);
const fillings = seeds(200, 1);
const rounds = seeds(8000, 7).map((seed, i) => ({ seed, pile: fillings[i % fillings.length]! }));

test("a grab without steering catches now and then, and no present gets most of the luck", () => {
  const caught = SLOTS.map(() => 0);
  for (const round of rounds) {
    const { status, slot } = evaluateLanding(replay(round, grab()));
    if (status === "caught") caught[slot!]!++;
  }
  const total = caught.reduce((a, b) => a + b);
  console.info({ rate: total / rounds.length, caught });
  expect(total / rounds.length).toBeGreaterThan(0.07);
  expect(total / rounds.length).toBeLessThan(0.14);
  expect(caught[7]! / rounds.length).toBeLessThan(0.03);
  expect(Math.max(...caught) / total).toBeLessThan(0.4);
  // Luck reaches the centre present and all four around it.
  for (const slot of [2, 6, 7, 8, 10]) expect(caught[slot]).toBeGreaterThan(40);
});

const gapOf = (round: (typeof rounds)[number]) => {
  const { seats } = pileFor(round.pile);
  const { trolleyX, trolleyZ } = initialState(round);
  const distance = (slot: number) =>
    Math.hypot((seats[7]!.x + seats[slot]!.x) / 2 - trolleyX, (seats[7]!.z + seats[slot]!.z) / 2 - trolleyZ);
  return [2, 6, 8, 10].reduce((a, b) => (distance(b) < distance(a) ? b : a));
};

test("starts vary over every gap around the centre, with room to steer each way", () => {
  const xs: number[] = [], zs: number[] = [];
  const count = new Map<number, number>();
  for (const round of rounds) {
    const s = initialState(round);
    expect(RAIL_HALF_WIDTH - Math.abs(s.trolleyX)).toBeGreaterThan(2.5);
    expect(RAIL_HALF_DEPTH - Math.abs(s.trolleyZ)).toBeGreaterThan(1.1);
    xs.push(s.trolleyX);
    zs.push(s.trolleyZ);
    count.set(gapOf(round), (count.get(gapOf(round)) ?? 0) + 1);
  }
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(2.4);
  expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(2.6);
  expect(count.size).toBe(4);
  for (const n of count.values()) expect(n / rounds.length).toBeGreaterThan(0.2);
});

test("the server, the browser and a rewind agree on the start, which survives a cleared cache", () => {
  for (const round of rounds.slice(0, 50)) {
    const first = initialState(round);
    for (let i = 0; i < 70; i++) pileFor(i);
    expect(initialState(round)).toEqual(first);
    const clock = new RoundClock(round, 0);
    expect(clock.state).toEqual(first);
    expect(clock.display()).toMatchObject({ trolleyX: first.trolleyX, landingX: first.trolleyX });
    const log = aim(first.elfAt % SLOTS.length, round).grab().sort(orderInputs);
    expect(runToTick(runToTick(first, 20, log), 1200, log)).toEqual(replay(round, [...log].reverse()));
    expect(sceneFields(first).landingZ).toBe(first.trolleyZ);
  }
});

test("solo and races start off centre, while other modes keep their starting positions", () => {
  const at = (s: { trolleyX: number; trolleyZ: number }) => [s.trolleyX, s.trolleyZ];
  for (const { seed, pile } of rounds.slice(0, 100)) {
    expect(at(initialState({ seed, pile }))).not.toEqual([0, 0]);
    expect(at(initialState({ seed }))).toEqual([0, 0]);
    expect(at(raceState(firstStart(pile), pile))).toEqual(at(initialState({ seed: pile, pile })));
    for (const mode of ["risk", "practice", "sweep"] as const)
      expect(at(initialState({ seed, pile, mode }))).toEqual([0, 0]);
  }
});

test("every present can be won from every gap", () => {
  let won = 0, tries = 0;
  for (const gap of [2, 6, 8, 10]) {
    const group = rounds.slice(0, 200).filter((round) => gapOf(round) === gap).slice(0, 20);
    expect(group).toHaveLength(20);
    for (const slot of SLOTS.keys()) {
      let here = 0;
      for (const round of group) {
        const landing = evaluateLanding(replay(round, aim(slot, round).grab()));
        here += Number(landing.slot === slot && landing.status === "caught");
      }
      expect(here, `slot ${slot} from the gap by ${gap}`).toBeGreaterThan(15);
      won += here;
      tries += group.length;
    }
  }
  console.info({ won, tries });
  expect(won / tries).toBeGreaterThan(0.95);
});
