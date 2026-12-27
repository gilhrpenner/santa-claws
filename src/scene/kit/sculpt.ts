import { BufferAttribute, BufferGeometry, Color, type ColorRepresentation } from "three";
import { recall, remember } from "./keep";

/**
 * A tiny digital clay studio. Shapes are distance functions that melt into each other;
 * `sculpt` skins the result with surface nets and bakes soft creases into vertex colours.
 */
export type Sdf = (x: number, y: number, z: number) => number;
export type V3 = readonly [number, number, number];

export type Lump = {
  d: Sdf;
  color: ColorRepresentation;
  /** How far this lump melts into the ones before it. */
  melt?: number;
  /** Carve this lump out instead of adding it. */
  cut?: boolean;
};

/** `Math.hypot` guards against overflow, which makes it several times slower. Sculpting takes
 * millions of these while the page loads. */
const hypot = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);

export function ball(c: V3, r: number | V3, tilt = 0): Sdf {
  const [cx, cy, cz] = c;
  if (typeof r === "number") return (x, y, z) => hypot(x - cx, y - cy, z - cz) - r;
  const [rx, ry, rz] = r;
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  return (x, y, z) => {
    const dx = x - cx;
    const dy = y - cy;
    const px = cos * dx + sin * dy;
    const py = cos * dy - sin * dx;
    const pz = z - cz;
    const k0 = hypot(px / rx, py / ry, pz / rz);
    const k1 = hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
    return k1 < 1e-6 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  };
}

/** A tapered stick from a to b. */
export function stick(a: V3, b: V3, ra: number, rb = ra): Sdf {
  const bx = b[0] - a[0];
  const by = b[1] - a[1];
  const bz = b[2] - a[2];
  const len = bx * bx + by * by + bz * bz || 1;
  return (x, y, z) => {
    const px = x - a[0];
    const py = y - a[1];
    const pz = z - a[2];
    const t = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / len));
    return hypot(px - bx * t, py - by * t, pz - bz * t) - (ra + (rb - ra) * t);
  };
}

export function block(c: V3, half: V3, round: number): Sdf {
  return (x, y, z) => {
    const qx = Math.abs(x - c[0]) - half[0] + round;
    const qy = Math.abs(y - c[1]) - half[1] + round;
    const qz = Math.abs(z - c[2]) - half[2] + round;
    return (
      hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) +
      Math.min(Math.max(qx, qy, qz), 0) -
      round
    );
  };
}

/** Upright cylinder with rounded rims; `r2` is the top radius. */
export function drum(c: V3, r: number, halfHeight: number, round: number, r2 = r): Sdf {
  return (x, y, z) => {
    const t = Math.min(1, Math.max(0, (y - c[1] + halfHeight) / (2 * halfHeight)));
    const qx = hypot(x - c[0], z - c[2]) - (r + (r2 - r) * t) + round;
    const qy = Math.abs(y - c[1]) - halfHeight + round;
    return hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - round;
  };
}

/** Ring around the given axis. */
export function ring(c: V3, r: number, tube: number, axis: "x" | "y" | "z" = "y"): Sdf {
  return (x, y, z) => {
    const px = x - c[0];
    const py = y - c[1];
    const pz = z - c[2];
    if (axis === "y") return hypot(hypot(px, pz) - r, py) - tube;
    if (axis === "z") return hypot(hypot(px, py) - r, pz) - tube;
    return hypot(hypot(py, pz) - r, px) - tube;
  };
}

type Options = { min: V3; max: V3; cell: number; /** Depth of baked creases, 0 to 1. */ crease?: number };

const EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
] as const;

export function sculpt(lumps: Lump[], options: Options): BufferGeometry {
  // Every sculpture has its own box.
  const key = JSON.stringify([options, lumps.length]);
  const kept = recall(key);
  if (kept) return kept;
  const work = carve(lumps, options);
  for (;;) {
    const step = work.next();
    if (!step.done) continue;
    remember(key, step.value);
    return step.value;
  }
}

/** The same work in small steps, so it can be spread over many frames. */
export function* carve(lumps: Lump[], { min, max, cell, crease = 0.55 }: Options): Generator<void, BufferGeometry> {
  const count = lumps.length;
  // Only lumps close enough to matter are measured; `focus` picks them for a neighbourhood.
  let nearby = lumps;
  const field: Sdf = (x, y, z) => {
    let d = 1e9;
    for (let i = 0; i < nearby.length; i++) {
      const lump = nearby[i]!;
      const k = lump.melt ?? 0.08;
      const e = lump.d(x, y, z);
      if (lump.cut) {
        const h = Math.max(k - Math.abs(d + e), 0) / k;
        d = Math.max(d, -e) + h * h * k * 0.25;
      } else {
        const h = Math.max(k - Math.abs(d - e), 0) / k;
        d = Math.min(d, e) - h * h * k * 0.25;
      }
    }
    return d;
  };
  const gap = new Float32Array(count);
  const focus = (x: number, y: number, z: number, radius: number) => {
    let closest = 1e9;
    for (let i = 0; i < count; i++) {
      gap[i] = lumps[i]!.d(x, y, z);
      if (!lumps[i]!.cut) closest = Math.min(closest, gap[i]!);
    }
    // Squashed balls overstate distance a little, hence the slack.
    nearby = lumps.filter((lump, i) => lump.cut || gap[i]! < (closest + radius * 2) * 1.35 + (lump.melt ?? 0.08) + cell);
  };

  const nx = Math.ceil((max[0] - min[0]) / cell) + 2;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 2;
  const nz = Math.ceil((max[2] - min[2]) / cell) + 2;
  const at = (x: number, y: number, z: number) => x + nx * (y + ny * z);
  const grid = new Float32Array(nx * ny * nz);

  // Skip whole blocks that are clearly inside or outside.
  const B = 4;
  const reach = cell * B * 0.5 * 1.74 * 1.35;
  for (let bz = 0; bz < nz; bz += B)
    for (let by = 0; by < ny; by += B) {
      yield;
      for (let bx = 0; bx < nx; bx += B) {
        const mx = min[0] + (bx + B / 2) * cell;
        const my = min[1] + (by + B / 2) * cell;
        const mz = min[2] + (bz + B / 2) * cell;
        focus(mx, my, mz, reach);
        const mid = field(mx, my, mz);
        const far = Math.abs(mid) > reach + cell;
        for (let z = bz; z < Math.min(nz, bz + B); z++)
          for (let y = by; y < Math.min(ny, by + B); y++)
            for (let x = bx; x < Math.min(nx, bx + B); x++)
              grid[at(x, y, z)] = far
                ? mid
                : field(min[0] + x * cell, min[1] + y * cell, min[2] + z * cell);
      }
    }

  const positions: number[] = [];
  const index: number[] = [];
  const cells = new Int32Array(nx * ny * nz).fill(-1);
  const corner = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++) {
    yield;
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = grid[at(x + (c & 1), y + ((c >> 1) & 1), z + (c >> 2))]!;
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (const [a, b] of EDGES) {
          const va = corner[a]!;
          const vb = corner[b]!;
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          sx += (a & 1) + ((b & 1) - (a & 1)) * t;
          sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          n++;
        }
        cells[at(x, y, z)] = positions.length / 3;
        positions.push(
          min[0] + (x + sx / n) * cell,
          min[1] + (y + sy / n) * cell,
          min[2] + (z + sz / n) * cell,
        );
      }
  }

  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let z = 1; z < nz - 1; z++) {
    yield;
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const inside = grid[at(x, y, z)]! < 0;
        if (inside !== grid[at(x + 1, y, z)]! < 0)
          quad(
            cells[at(x, y - 1, z - 1)]!, cells[at(x, y, z - 1)]!,
            cells[at(x, y, z)]!, cells[at(x, y - 1, z)]!, !inside,
          );
        if (inside !== grid[at(x, y + 1, z)]! < 0)
          quad(
            cells[at(x - 1, y, z - 1)]!, cells[at(x - 1, y, z)]!,
            cells[at(x, y, z)]!, cells[at(x, y, z - 1)]!, !inside,
          );
        if (inside !== grid[at(x, y, z + 1)]! < 0)
          quad(
            cells[at(x - 1, y - 1, z)]!, cells[at(x, y - 1, z)]!,
            cells[at(x, y, z)]!, cells[at(x - 1, y, z)]!, !inside,
          );
      }
  }

  const total = positions.length / 3;
  const position = new Float32Array(positions);
  const normal = new Float32Array(total * 3);
  const color = new Float32Array(total * 3);
  const paints = lumps.map((l) => new Color(l.color));
  const e = cell * 0.4;
  for (let i = 0; i < total; i++) {
    if (i % 64 === 0) yield;
    let x = position[i * 3]!;
    let y = position[i * 3 + 1]!;
    let z = position[i * 3 + 2]!;
    focus(x, y, z, cell * 7.5);
    let gx = 0;
    let gy = 0;
    let gz = 0;
    for (let pass = 0; pass < 2; pass++) {
      gx = field(x + e, y, z) - field(x - e, y, z);
      gy = field(x, y + e, z) - field(x, y - e, z);
      gz = field(x, y, z + e) - field(x, y, z - e);
      const len = hypot(gx, gy, gz) || 1;
      gx /= len;
      gy /= len;
      gz /= len;
      if (pass === 0) {
        // Pull the vertex onto the true surface, but never far enough to fold the mesh.
        const pull = Math.max(-cell * 0.5, Math.min(cell * 0.5, field(x, y, z)));
        x -= gx * pull;
        y -= gy * pull;
        z -= gz * pull;
      }
    }
    position.set([x, y, z], i * 3);
    normal.set([gx, gy, gz], i * 3);

    let d = 1e9;
    let r = 1;
    let g = 1;
    let b = 1;
    for (let l = 0; l < count; l++) {
      const lump = lumps[l]!;
      const v = lump.d(x, y, z);
      const k = Math.max(lump.melt ?? 0.08, cell * 0.6);
      const paint = paints[l]!;
      let mix: number;
      if (lump.cut) {
        mix = Math.max(0, 1 - Math.abs(v) / k);
        d = Math.max(d, -v);
      } else {
        const h = Math.max(k - Math.abs(d - v), 0) / k;
        mix = v < d ? 1 - h * h * 0.5 : h * h * 0.5;
        d = Math.min(d, v) - h * h * k * 0.25;
      }
      r += (paint.r - r) * mix;
      g += (paint.g - g) * mix;
      b += (paint.b - b) * mix;
    }
    const near = cell * 2.5;
    const wide = cell * 7;
    const open =
      0.5 * Math.min(1, Math.max(0, field(x + gx * near, y + gy * near, z + gz * near) / near)) +
      0.5 * Math.min(1, Math.max(0, field(x + gx * wide, y + gy * wide, z + gz * wide) / wide));
    const shade = 1 - crease * (1 - open);
    color.set([r * shade, g * shade, b * shade], i * 3);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("color", new BufferAttribute(color, 3));
  geometry.setIndex(index);
  return geometry;
}
