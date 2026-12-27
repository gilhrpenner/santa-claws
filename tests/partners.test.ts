import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { SLOTS } from "../shared/contract";
import { pileFor } from "../shared/pile";
import { dealPartners, PARTNERS, partnerFor } from "../src/partners";
import { cardUV } from "../src/scene/parts/cards";

const names = (seed?: number) => dealPartners(seed).map((index) => partnerFor(index).name);
const seeds = [undefined, ...Array.from({ length: 80 }, (_, i) => i * 7919)];

test("every filling has every partner, several Convex balls, and nobody else crowds it", () => {
  for (const seed of seeds) {
    const balls = names(seed);
    expect(balls).toHaveLength(pileFor(seed).spheres.length);
    const count = (name: string) => balls.filter((ball) => ball === name).length;
    expect(balls[7]).toBe("Convex");
    expect(balls.slice(0, SLOTS.length).filter((ball) => ball === "Convex")).toHaveLength(2);
    expect(count("Convex")).toBe(5);
    expect(count("Composio")).toBe(1);
    expect(count("Daytona")).toBe(1);
    for (const { name } of PARTNERS) {
      expect(count(name), name).toBeGreaterThan(0);
      if (name !== "Convex") expect(count(name), name).toBeLessThan(4);
    }
  }
});

test("the seed alone decides the logos, and every partner gets its turn to be grabbed", () => {
  expect(names(42)).toEqual(names(42));
  expect(names(42)).not.toEqual(names(43));
  const grabbable = new Set(seeds.flatMap((seed) => names(seed).slice(0, SLOTS.length)));
  expect(grabbable.size).toBe(PARTNERS.length);
});

test("every shell has local artwork, an enamel colour and a distinct reveal tile", () => {
  const tiles = new Set<string>();
  for (const [index, { src, color }] of PARTNERS.entries()) {
    expect(readFileSync("public" + src, "utf8")).toContain("<svg");
    expect(color).toMatch(/^#[0-9a-f]{6}$/i);
    const { u, v, w, h } = cardUV(index);
    expect(Math.min(u, v)).toBeGreaterThanOrEqual(0);
    expect(Math.max(u + w, v + h)).toBeLessThanOrEqual(1);
    tiles.add(`${u},${v}`);
  }
  expect(tiles.size).toBe(PARTNERS.length);
});
