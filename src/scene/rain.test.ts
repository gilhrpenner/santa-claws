import { expect, test } from "vitest";
import { INNER_X, INNER_Z, BED_Y } from "../../shared/heap";
import { pileFor } from "../../shared/pile";
import { Rain } from "./rain";

test("unseeded replays start at rest without a pour", () => {
  const rain = new Rain(pileFor(), 13);
  expect(rain.done).toBe(true);
  expect(rain.drops.every((d) => d.at.x === d.home.x && d.at.y === d.home.y && d.at.z === d.home.z)).toBe(
    true,
  );
});

test.each([0, 3, 8, 16, 77, 2 ** 32 - 1])(
  "filling %s rains in, bounces and ends exactly where it is played",
  (seed) => {
    const pile = pileFor(seed);
    const rain = new Rain(pile, seed === 77 ? 15.25 : 13, seed);
    const santa = { x: 0, y: 9, z: 0 };
    const heard = new Set<number>();
    let floorHits = 0;
    let pileHits = 0;
    let bounced = 0;
    let jump = 0;
    let frames = 0;
    let squeezed = 0;
    while (!rain.done) {
      const before = rain.drops.map(({ at, v, state }) => ({ ...at, vy: v.y, state }));
      if (seed === 16) {
        santa.x = 1.5 * Math.sin(rain.time * 0.42);
        santa.z = 0.7 * Math.sin(rain.time * 0.31);
      }
      rain.step(1 / 60, seed === 3 ? undefined : santa);
      for (const { index, on, x, y, z } of rain.hits) {
        if (on === "santa") continue;
        const { home, landed } = rain.drops[index]!;
        expect(heard.has(index)).toBe(false);
        heard.add(index);
        expect(landed).toBeGreaterThanOrEqual(rain.time - 1 / 60);
        if (on === "velvet") {
          floorHits++;
          // Allow for penetration within a physics step.
          expect(y - home.r).toBeLessThan(BED_Y + 0.12);
        } else {
          pileHits++;
          const supported = rain.drops.some(
            ({ state, home: b }) =>
              state === "home" && b.y < y && Math.hypot(x - b.x, y - b.y, z - b.z) <= home.r + b.r + 1e-6,
          );
          expect(supported).toBe(true);
        }
      }
      rain.drops.forEach((drop, i) => {
        const { at, home, state } = drop;
        if (state === "waiting") return;
        expect(at.y).toBeGreaterThanOrEqual(home.y - 0.3);
        expect(Math.abs(at.x)).toBeLessThan(INNER_X + 0.3);
        expect(Math.abs(at.z)).toBeLessThan(INNER_Z + 0.4);
        const prior = before[i]!;
        const travel = Math.hypot(at.x - prior.x, at.y - prior.y, at.z - prior.z);
        jump = Math.max(jump, travel);
        if (state === "home" && prior.state === "falling") expect(travel).toBeLessThan(0.01);
        if (prior.vy < -3 && drop.v.y > 1.2) bounced++;
        if (state !== "falling") return;
        frames++;
        const overlap = rain.drops.map(({ home: b, state }) =>
          state === "home" ? home.r + b.r - Math.hypot(at.x - b.x, at.y - b.y, at.z - b.z) : 0,
        );
        if (Math.max(...overlap) > 0.3) squeezed++;
      });
      expect(rain.time).toBeLessThan(4.5);
    }
    expect(floorHits).toBeGreaterThan(0);
    expect(pileHits).toBeGreaterThan(0);
    expect(heard.size).toBeGreaterThan(pile.spheres.length * 0.8);
    expect(bounced).toBeGreaterThan(pile.spheres.length * 0.6);
    // Nothing teleports. A jostled ball hardly ever has to squeeze past one that lies still.
    expect(jump).toBeLessThan(0.6);
    expect(squeezed / frames).toBeLessThan(0.03);
    for (const { at, home, v, spin } of rain.drops) {
      expect(v).toEqual({ x: 0, y: 0, z: 0 });
      expect(spin).toEqual(v);
      expect(at).toEqual({ x: home.x, y: home.y, z: home.z });
    }
  },
);
