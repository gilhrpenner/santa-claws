import { expect, test } from "vitest";
import { CHUTE, RAIL_HALF_DEPTH, RAIL_HALF_WIDTH, SLOTS } from "../shared/contract";
import { MAX_X, MAX_Z } from "../shared/contact";
import { GUARD, BED_Y, MAX_FILLERS, INNER_X, INNER_Z, standard, type Sphere } from "../shared/heap";
import { fullPile, isPileSeed, pileFor } from "../shared/pile";
import { evaluateLanding, initialState, replay } from "../shared/sim";
import { aim } from "./aim";

const seeds = Array.from({ length: 300 }, (_, i) => Math.imul(i, 0x9e3779b1) >>> 0);
const piles = seeds.map((seed) => pileFor(seed));
const gap = (a: Sphere, b: Sphere) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - a.r - b.r;

test("unseeded turns keep the original numbered landing coordinates", () => {
  expect(pileFor()).toBe(standard);
  expect(standard.seats.map(({ x, z }) => ({ x, z }))).toEqual(SLOTS.map(({ x, z }) => ({ x, z })));
});

test("only the centre Convex capsule is oversized, including on the fixed layout", () => {
  for (const { seats, heap, spheres } of [standard, ...piles]) {
    expect(heap.length).toBeGreaterThanOrEqual(20);
    expect(spheres).toEqual([...seats, ...heap]);
    expect(spheres.map((ball) => ball.r)).toEqual(spheres.map((_, i) => (i === 7 ? 0.96 : 0.8)));
  }
});

test("every filling is separate shells inside the glass, clear of the chute", () => {
  for (const { spheres, seats } of piles) {
    for (const [i, a] of spheres.entries()) {
      expect(Math.abs(a.x) + a.r).toBeLessThanOrEqual(INNER_X + 0.27);
      expect(Math.abs(a.z) + a.r).toBeLessThanOrEqual(INNER_Z + 0.35);
      expect(a.x - a.r > GUARD.x || a.z + a.r < GUARD.z).toBe(true);
      for (let j = i + 1; j < spheres.length; j++) expect(gap(a, spheres[j]!)).toBeGreaterThan(-1e-3);
    }
    const heights = seats.map(({ y }) => y);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(1.2);
  }
});

test("every present can be reached and won, and stays the nearest one to its own centre", () => {
  const fallbacks = piles.filter((pile) => pile === standard);
  expect(fallbacks).toHaveLength(0);
  for (const seed of [undefined, ...seeds]) {
    const pile = pileFor(seed);
    for (const [i, seat] of pile.seats.entries()) {
      expect(Math.abs(seat.x)).toBeLessThanOrEqual(Math.min(MAX_X, RAIL_HALF_WIDTH));
      expect(Math.abs(seat.z)).toBeLessThanOrEqual(Math.min(MAX_Z, RAIL_HALF_DEPTH));
      const s = {
        ...initialState({ seed: 1, mode: "practice", pile: seed }),
        trolleyX: seat.x,
        trolleyZ: seat.z,
      };
      expect(evaluateLanding(s, fullPile)).toMatchObject({ slot: i, status: "caught" });
    }
    const chute = { ...initialState({ seed: 1, pile: seed }), trolleyX: CHUTE.x, trolleyZ: CHUTE.z };
    expect(evaluateLanding(chute).slot).toBeNull();
  }
});

test("fillings differ from each other in position and height", () => {
  const spread = (axis: "x" | "y" | "z", i: number) => {
    const values = piles.map(({ seats }) => seats[i]![axis]);
    return Math.max(...values) - Math.min(...values);
  };
  for (const i of SLOTS.keys()) {
    expect(spread("x", i)).toBeGreaterThan(0.3);
    expect(spread("y", i)).toBeGreaterThan(1.2);
    expect(spread("z", i)).toBeGreaterThan(0.3);
  }
});

test("a filling is the same however it is reached, and a replay grabs the same present", () => {
  const first = structuredClone(pileFor(99));
  for (let i = 1000; i < 1100; i++) pileFor(i); // Pushes it out of the cache.
  expect(pileFor(99)).toEqual(first);
  // Shared with the server, so nothing may depend on how an engine rounds a sine.
  for (const { x, y, z, r } of [...first.seats, ...first.heap])
    for (const n of [x, y, z, r]) expect(Math.abs(n * 1024 - Math.round(n * 1024))).toBeLessThan(0.52);
  let won = 0;
  for (let i = 0; i < 130; i++) {
    const round = { seed: i, pile: seeds[Math.floor(i / 13)]! };
    const landing = evaluateLanding(replay(round, aim(i % 13, round).grab()));
    won += Number(landing.slot === i % 13 && landing.status === "caught");
  }
  expect(won).toBeGreaterThan(120);
});

test("only whole 32-bit numbers name a filling", () => {
  for (const seed of [0, 1, 2 ** 32 - 1]) expect(isPileSeed(seed)).toBe(true);
  for (const seed of [-1, 0.5, 2 ** 32, NaN, Infinity]) expect(isPileSeed(seed)).toBe(false);
});

test("upper filler balls have three permanent supports, even after all prizes are removed", () => {
  for (const { heap, seats } of [standard, ...piles]) {
    expect(heap.length).toBeLessThanOrEqual(MAX_FILLERS);
    const under = (ball: Sphere) => heap.filter((b) => b.y < ball.y && gap(ball, b) < 0.01);
    const elevated = (a: Sphere) => a.y - a.r > BED_Y + 0.015;
    for (const a of [...heap, ...seats]) if (!elevated(a)) expect(a.y - a.r).toBeCloseTo(BED_Y, 6);
    for (const a of heap.filter(elevated)) {
      const contacts = under(a);
      expect(contacts.length).toBeGreaterThanOrEqual(3);
      // No line through the centre may leave every support on the same side.
      for (const b of contacts) {
        const cross = contacts.map((c) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
        expect(Math.min(...cross)).toBeLessThan(0);
        expect(Math.max(...cross)).toBeGreaterThan(0);
      }
    }
    for (const a of seats.filter(elevated))
      expect(under(a).some((b) => Math.hypot(a.x - b.x, a.z - b.z) < 0.2)).toBe(true);
  }
});
