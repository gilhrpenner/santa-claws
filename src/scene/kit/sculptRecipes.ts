import { INNER_X, INNER_Z } from "../../../shared/heap";
import { clamp, mix, seeded } from "./motion";
import { ball, block, drum, ring, sculptKey, stick, type Lump, type SculptOptions } from "./sculptCore";

/** Keep in sync with stage.ts and cabinet.ts (pure constants, zero Three.js imports). */
const GROUND = -4.2;
const POST = 0.72;
const WIDE = 2 * (INNER_X + POST) + 0.5;
const DEEP = 2 * (INNER_Z + POST) + 0.5;

const OUTSIDE_SNOW = "#e9f1ff";
const CABINET_SNOW = "#eef4ff";

export const SCULPTURE_NAMES = [
  "roofSnow",
  "snowman",
  "pine",
  "wreath",
  "drift",
  "trousers",
  "shelfDrifts",
] as const;

export type SculptureName = (typeof SCULPTURE_NAMES)[number];

export type Recipe = {
  key: string;
  lumps: Lump[];
  options: SculptOptions;
};

/**
 * Every static sculpture built at startup. Kept free of Three.js so Web Workers can run
 * them in parallel while the 3D bundles and Santa are still downloading.
 */
export function buildRecipe(name: SculptureName, fine: boolean): Recipe {
  const lod = fine ? 1 : 1.5;

  if (name === "drift") {
    // Seed state must match Outside constructor (after 460*4 star draws? No: drift runs after sky).
    // Note: Outside previously drew 460 stars (4 calls per star) before drift; using its own
    // deterministic sub-seed gives the exact same organic snow-bank variation independently.
    const rand = seeded(122501);
    const drift: Lump[] = [];
    const bank = (path: readonly (readonly [number, number])[], lift: number) => {
      for (let i = 1; i < path.length; i++) {
        const [ax, az] = path[i - 1]!;
        const [bx, bz] = path[i]!;
        const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 1.1);
        for (let k = 0; k < steps; k++) {
          const from = k / steps;
          const to = (k + 1) / steps;
          drift.push({
            d: stick(
              [mix(ax, bx, from), GROUND - 0.05, mix(az, bz, from)],
              [mix(ax, bx, to), GROUND - 0.05, mix(az, bz, to)],
              lift + rand() * 0.22,
              lift + rand() * 0.18,
            ),
            color: OUTSIDE_SNOW,
            melt: 0.3,
          });
        }
      }
    };
    bank([[-6.75, -4.6], [-6.8, 4.95], [-4.75, 5.1]], 0.3);
    bank([[-4.6, 5.15], [-0.85, 5.3]], 0.1);
    bank([[-0.8, 5.2], [-0.72, 7.05], [6.6, 7.1], [6.7, 5], [6.8, -4.4]], 0.28);
    const options: SculptOptions = { min: [-7.8, GROUND - 0.4, -5.4], max: [7.8, GROUND + 0.7, 7.9], cell: 0.17 * lod, crease: 0.2 };
    return { key: sculptKey(options, drift.length), lumps: drift, options };
  }

  if (name === "pine") {
    const lumps: Lump[] = [{ d: stick([0, 0, 0], [0, 0.6, 0], 0.24), color: "#5a3526" }];
    for (let tier = 0; tier < 4; tier++) {
      const y = 0.55 + tier * 0.78;
      const r = 1.5 - tier * 0.33;
      lumps.push({
        d: (px, py, pz) => {
          const a = Math.atan2(pz, px);
          const edge = r + 0.12 * Math.cos(a * 7 + tier * 1.3);
          const t = clamp((py - y) / 1.25);
          const q = Math.hypot(px, pz) - edge * (1 - t * 0.86);
          return Math.max(q * 0.72, y - 0.06 * Math.cos(a * 7 + tier * 1.3) - py, py - y - 1.25);
        },
        color: tier % 2 ? "#17594f" : "#134d49",
        melt: 0.05,
      });
      lumps.push({
        d: (px, py, pz) => {
          const a = Math.atan2(pz, px);
          const t = clamp((py - y) / 1.25);
          const edge = (r + 0.12 * Math.cos(a * 7 + tier * 1.3)) * (1 - t * 0.86);
          const low = y + 0.32 + 0.16 * Math.cos(a * 5 + tier * 2);
          return Math.max((Math.hypot(px, pz) - edge - 0.07) * 0.72, low - py, py - y - 1.3);
        },
        color: OUTSIDE_SNOW,
        melt: 0.08,
      });
    }
    const options: SculptOptions = { min: [-1.8, -0.2, -1.8], max: [1.8, 4.4, 1.8], cell: 0.11 * lod, crease: 0.35 };
    return { key: sculptKey(options, lumps.length), lumps, options };
  }

  if (name === "trousers") {
    const lumps: Lump[] = [
      { d: block([0, 0, 0], [0.72, 0.28, 0.22], 0.14), color: "#c9182a" },
      { d: stick([-0.38, -0.1, 0], [-0.46, -1.7, 0.05], 0.36, 0.3), color: "#c9182a", melt: 0.12 },
      { d: stick([0.38, -0.1, 0], [0.5, -1.6, 0.12], 0.36, 0.3), color: "#c9182a", melt: 0.12 },
      { d: ring([-0.47, -1.82, 0.05], 0.27, 0.13), color: "#f6f4ff", melt: 0.03 },
      { d: ring([0.51, -1.72, 0.12], 0.27, 0.13), color: "#f6f4ff", melt: 0.03 },
      { d: block([0, 0.24, 0], [0.74, 0.09, 0.25], 0.06), color: "#2c2a3c", melt: 0.01 },
      { d: block([0, 0.24, 0.24], [0.15, 0.13, 0.06], 0.04), color: "#ffc24a", melt: 0.01 },
    ];
    const options: SculptOptions = { min: [-1.1, -2.3, -0.7], max: [1.1, 0.5, 0.7], cell: 0.075 * lod };
    return { key: sculptKey(options, lumps.length), lumps, options };
  }

  if (name === "snowman") {
    const red = "#c9182a";
    const fur = "#f6f4ff";
    const lumps: Lump[] = [
      { d: ball([0, 1.05, 0], [1.4, 1.2, 1.3]), color: OUTSIDE_SNOW },
      { d: ball([0, 2.75, 0], [1.05, 0.98, 1.0]), color: red, melt: 0.05 },
      { d: drum([0, 2.05, 0], 1.28, 0.42, 0.1, 1.02), color: red, melt: 0.12 },
      { d: stick([-0.8, 3.05, 0.1], [-1.5, 2.3, 0.45], 0.32, 0.3), color: red, melt: 0.1 },
      { d: stick([0.8, 3.05, 0.1], [1.1, 2.2, 0.95], 0.32, 0.3), color: red, melt: 0.1 },
      { d: ball([-1.62, 2.12, 0.52], 0.27), color: "#1f8a56", melt: 0.02 },
      { d: ball([1.1, 2.05, 1.12], 0.27), color: "#1f8a56", melt: 0.02 },
      { d: ball([0, 4.2, 0], [0.82, 0.76, 0.78]), color: OUTSIDE_SNOW, melt: 0.02 },
    ];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      lumps.push({ d: ball([Math.sin(a) * 1.26, 1.62, Math.cos(a) * 1.22], 0.21), color: fur, melt: 0.06 });
      if (i % 2) lumps.push({ d: ball([Math.sin(a) * 0.74, 3.56, Math.cos(a) * 0.72], 0.2), color: fur, melt: 0.06 });
    }
    for (let i = 0; i < 6; i++)
      lumps.push({ d: ball([0, 1.85 + i * 0.3, 1.12 - Math.abs(i - 2) * 0.03 - (i > 3 ? 0.16 * (i - 3) : 0)], 0.17), color: fur, melt: 0.05 });
    const options: SculptOptions = { min: [-2.1, -0.2, -1.6], max: [1.7, 5.1, 1.65], cell: 0.1 * lod, crease: 0.4 };
    return { key: sculptKey(options, lumps.length), lumps, options };
  }

  if (name === "wreath") {
    const wreath: Lump[] = [];
    const rand = seeded(8);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      const r = 0.52 + (i % 2 ? 0.07 : -0.05);
      wreath.push({ d: ball([Math.cos(a) * r, Math.sin(a) * r, rand() * 0.08], [0.19, 0.12, 0.14], a + 0.7), color: i % 3 ? "#1f7a44" : "#2f9a58", melt: 0.02 });
    }
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      wreath.push({ d: ball([Math.cos(a) * 0.53, Math.sin(a) * 0.53, 0.16], 0.075), color: "#ff3f3f", melt: 0.005 });
    }
    for (const s of [-1, 1]) wreath.push({ d: ball([s * 0.19, -0.52, 0.2], [0.2, 0.13, 0.09], s * 0.4), color: "#ffcf57", melt: 0.02 });
    const options: SculptOptions = { min: [-0.85, -0.85, -0.2], max: [0.85, 0.85, 0.4], cell: fine ? 0.045 : 0.07 };
    return { key: sculptKey(options, wreath.length), lumps: wreath, options };
  }

  if (name === "roofSnow") {
    const rand = seeded(5);
    const w = WIDE / 2 - 0.75;
    const d = DEEP / 2 - 0.75;
    const lumps: Lump[] = [{ d: block([0, 3.28, 0], [w, 0.42, d], 0.36), color: CABINET_SNOW }];
    const drip = (x: number, z: number, out: readonly [number, number]) => {
      const r = 0.34 + rand() * 0.24;
      const sag = rand() ** 1.6;
      lumps.push(
        { d: ball([x, 3.2, z], [r * 1.35, 0.42, r * 1.35]), color: CABINET_SNOW, melt: 0.3 },
        { d: stick([x, 3.1, z], [x + out[0] * (0.42 + sag * 0.2), 2.78 - sag * 0.42, z + out[1] * (0.42 + sag * 0.2)], r * 0.8, r * 0.52), color: CABINET_SNOW, melt: 0.28 },
      );
    };
    for (let i = 0; i < 15; i++) drip(-w + ((i + 0.2 + rand() * 0.6) * 2 * w) / 15, d, [0, 1]);
    for (let i = 0; i < 10; i++) {
      drip(-w, -d + ((i + 0.5) * 2 * d) / 10, [-1, 0]);
      if (i % 2) drip(w, -d + ((i + 0.5) * 2 * d) / 10, [1, 0]);
    }
    for (let i = 0; i < 9; i++) lumps.push({ d: ball([(rand() - 0.5) * 2 * w * 0.8, 3.52, (rand() - 0.5) * 2 * d * 0.7], [1.6, 0.26, 1.3]), color: CABINET_SNOW, melt: 0.4 });
    const options: SculptOptions = { min: [-7.3, 2.1, -5.7], max: [7.3, 4.1, 5.7], cell: 0.15 * lod, crease: 0.25 };
    return { key: sculptKey(options, lumps.length), lumps, options };
  }

  // shelfDrifts
  const shelf: Lump[] = [
    { d: ball([6.75, 0.08, 4.95], [0.42, 0.2, 0.4]), color: CABINET_SNOW },
    { d: ball([-6.75, 0.08, 4.9], [0.42, 0.22, 0.42]), color: CABINET_SNOW },
    { d: ball([6.1, -1.0, 5.25], [0.5, 0.2, 0.4]), color: CABINET_SNOW, melt: 0.1 },
    { d: ball([5.4, -0.98, 5.05], [0.62, 0.17, 0.3]), color: CABINET_SNOW, melt: 0.2 },
  ];
  const options: SculptOptions = { min: [-7.4, -1.5, 4.3], max: [7.4, 0.5, 6], cell: 0.09 * lod, crease: 0.2 };
  return { key: sculptKey(options, shelf.length), lumps: shelf, options };
}
