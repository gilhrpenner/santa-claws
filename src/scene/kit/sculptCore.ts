/**
 * Pure-math SDF surface-nets sculptor (no Three.js imports so it runs in Web Workers).
 * Shapes are distance functions that melt into each other; `sculptRaw` skins the result
 * with surface nets and bakes soft creases into linear-sRGB vertex colours.
 */
export type Sdf = ((x: number, y: number, z: number) => number) & {
  /** Optional conservative bounding sphere [cx, cy, cz, radius] for fast spatial culling. */
  bound?: readonly [number, number, number, number];
};
export type V3 = readonly [number, number, number];

export type Lump = {
  d: Sdf;
  color: string | number;
  /** How far this lump melts into the ones before it. */
  melt?: number;
  /** Carve this lump out instead of adding it. */
  cut?: boolean;
};

export type SculptOptions = {
  min: V3;
  max: V3;
  cell: number;
  /** Depth of baked creases, 0 to 1. */
  crease?: number;
};

export type RawGeometry = {
  position: Float32Array<ArrayBuffer>;
  normal: Float32Array<ArrayBuffer>;
  color: Float32Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer>;
};

/** `Math.hypot` guards against overflow, which makes it several times slower. */
const hypot = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);

export function ball(c: V3, r: number | V3, tilt = 0): Sdf {
  const [cx, cy, cz] = c;
  if (typeof r === "number") {
    const fn: Sdf = (x, y, z) => hypot(x - cx, y - cy, z - cz) - r;
    fn.bound = [cx, cy, cz, r];
    return fn;
  }
  const [rx, ry, rz] = r;
  const invRx = 1 / rx, invRy = 1 / ry, invRz = 1 / rz;
  const invRx2 = invRx * invRx, invRy2 = invRy * invRy, invRz2 = invRz * invRz;
  const minR = -Math.min(rx, ry, rz);
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const fn: Sdf = (x, y, z) => {
    const dx = x - cx;
    const dy = y - cy;
    const px = cos * dx + sin * dy;
    const py = cos * dy - sin * dx;
    const pz = z - cz;
    const k0 = hypot(px * invRx, py * invRy, pz * invRz);
    const k1 = hypot(px * invRx2, py * invRy2, pz * invRz2);
    return k1 < 1e-6 ? minR : (k0 * (k0 - 1)) / k1;
  };
  fn.bound = [cx, cy, cz, Math.max(rx, ry, rz)];
  return fn;
}

/** A tapered stick from a to b. */
export function stick(a: V3, b: V3, ra: number, rb = ra): Sdf {
  const ax = a[0], ay = a[1], az = a[2];
  const bx = b[0] - ax;
  const by = b[1] - ay;
  const bz = b[2] - az;
  const len = bx * bx + by * by + bz * bz || 1;
  const invLen = 1 / len;
  const dr = rb - ra;
  const fn: Sdf = (x, y, z) => {
    const px = x - ax;
    const py = y - ay;
    const pz = z - az;
    const rawT = (px * bx + py * by + pz * bz) * invLen;
    const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
    return hypot(px - bx * t, py - by * t, pz - bz * t) - (ra + dr * t);
  };
  fn.bound = [ax + bx * 0.5, ay + by * 0.5, az + bz * 0.5, Math.sqrt(len) * 0.5 + Math.max(ra, rb)];
  return fn;
}

export function block(c: V3, half: V3, round: number): Sdf {
  const cx = c[0], cy = c[1], cz = c[2];
  const hx = half[0] - round, hy = half[1] - round, hz = half[2] - round;
  const fn: Sdf = (x, y, z) => {
    const qx = Math.abs(x - cx) - hx;
    const qy = Math.abs(y - cy) - hy;
    const qz = Math.abs(z - cz) - hz;
    const mx = qx > 0 ? qx : 0;
    const my = qy > 0 ? qy : 0;
    const mz = qz > 0 ? qz : 0;
    const inside = qx > qy ? (qx > qz ? qx : qz) : (qy > qz ? qy : qz);
    return hypot(mx, my, mz) + (inside < 0 ? inside : 0) - round;
  };
  fn.bound = [cx, cy, cz, hypot(half[0], half[1], half[2])];
  return fn;
}

/** Upright cylinder with rounded rims; `r2` is the top radius. */
export function drum(c: V3, r: number, halfHeight: number, round: number, r2 = r): Sdf {
  const cx = c[0], cy = c[1], cz = c[2];
  const inv2H = 1 / (2 * halfHeight);
  const dr = r2 - r;
  const fn: Sdf = (x, y, z) => {
    const rawT = (y - cy + halfHeight) * inv2H;
    const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
    const qx = hypot(x - cx, z - cz) - (r + dr * t) + round;
    const qy = Math.abs(y - cy) - halfHeight + round;
    const mx = qx > 0 ? qx : 0;
    const my = qy > 0 ? qy : 0;
    const inside = qx > qy ? qx : qy;
    return hypot(mx, my) + (inside < 0 ? inside : 0) - round;
  };
  fn.bound = [cx, cy, cz, hypot(Math.max(r, r2), halfHeight)];
  return fn;
}

/** Ring around the given axis. */
export function ring(c: V3, r: number, tube: number, axis: "x" | "y" | "z" = "y"): Sdf {
  const cx = c[0], cy = c[1], cz = c[2];
  let fn: Sdf;
  if (axis === "y") fn = (x, y, z) => hypot(hypot(x - cx, z - cz) - r, y - cy) - tube;
  else if (axis === "z") fn = (x, y, z) => hypot(hypot(x - cx, y - cy) - r, z - cz) - tube;
  else fn = (x, y, z) => hypot(hypot(y - cy, z - cz) - r, x - cx) - tube;
  fn.bound = [cx, cy, cz, r + tube];
  return fn;
}

const EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
] as const;

/** Matches Three.js `Color.setStyle` sRGB-to-linear conversion for `#rgb`, `#rrggbb` and 24-bit ints. */
function parseLinearColor(color: string | number): readonly [number, number, number] {
  let hex: number;
  if (typeof color === "number") {
    hex = color;
  } else {
    const s = color.startsWith("#") ? color.slice(1) : color;
    hex = s.length === 3
      ? parseInt(s[0]! + s[0]! + s[1]! + s[1]! + s[2]! + s[2]!, 16)
      : parseInt(s, 16);
  }
  const srgb = (v: number) => {
    const c = v / 255;
    return c < 0.04045 ? c * 0.0773993808 : (c * 0.9478672986 + 0.0521327014) ** 2.4;
  };
  return [srgb((hex >> 16) & 255), srgb((hex >> 8) & 255), srgb(hex & 255)];
}

export function sculptKey(options: SculptOptions, lumpCount: number) {
  return JSON.stringify([options, lumpCount]);
}

/** Synchronous fast-path sculptor: bounding-sphere focus, zero-alloc inner loops, 4-tap tetrahedron gradients. */
export function sculptRaw(lumps: Lump[], { min, max, cell, crease = 0.55 }: SculptOptions): RawGeometry {
  const count = lumps.length;
  const fns = lumps.map((l) => l.d);
  const melts = new Float32Array(count);
  const cuts = new Uint8Array(count);
  const hasBound = new Uint8Array(count);
  const bCx = new Float32Array(count);
  const bCy = new Float32Array(count);
  const bCz = new Float32Array(count);
  const bR = new Float32Array(count);
  const paintsR = new Float32Array(count);
  const paintsG = new Float32Array(count);
  const paintsB = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const l = lumps[i]!;
    melts[i] = l.melt ?? 0.08;
    cuts[i] = l.cut ? 1 : 0;
    const b = l.d.bound;
    if (b) {
      hasBound[i] = 1;
      bCx[i] = b[0];
      bCy[i] = b[1];
      bCz[i] = b[2];
      bR[i] = b[3];
    }
    const [r, g, bl] = parseLinearColor(l.color);
    paintsR[i] = r;
    paintsG[i] = g;
    paintsB[i] = bl;
  }

  const nearIdx = new Int32Array(count);
  let nearLen = 0;
  const gap = new Float32Array(count);

  const field = (x: number, y: number, z: number) => {
    let d = 1e9;
    for (let i = 0; i < nearLen; i++) {
      const idx = nearIdx[i]!;
      const k = melts[idx]!;
      const e = fns[idx]!(x, y, z);
      if (cuts[idx]) {
        const ad = Math.abs(d + e);
        if (ad < k) {
          const h = (k - ad) / k;
          d = (d > -e ? d : -e) + h * h * k * 0.25;
        } else if (-e > d) {
          d = -e;
        }
      } else {
        const ad = Math.abs(d - e);
        if (ad < k) {
          const h = (k - ad) / k;
          d = (d < e ? d : e) - h * h * k * 0.25;
        } else if (e < d) {
          d = e;
        }
      }
    }
    return d;
  };

  const focus = (x: number, y: number, z: number, radius: number) => {
    let closest = 1e9;
    const margin = radius * 2;
    for (let i = 0; i < count; i++) {
      if (hasBound[i] && !cuts[i]) {
        const dx = x - bCx[i]!;
        const dy = y - bCy[i]!;
        const dz = z - bCz[i]!;
        const lb = Math.sqrt(dx * dx + dy * dy + dz * dz) - bR[i]!;
        // Conservative lower bound (squashed balls overstate distance by <=1.35x, never understate by >1x).
        if (lb > (closest + margin) * 1.35 + melts[i]! + cell) {
          gap[i] = 1e9;
          continue;
        }
      }
      const g = fns[i]!(x, y, z);
      gap[i] = g;
      if (!cuts[i] && g < closest) closest = g;
    }
    const baseThresh = (closest + margin) * 1.35 + cell;
    nearLen = 0;
    for (let i = 0; i < count; i++) {
      if (cuts[i] || gap[i]! < baseThresh + melts[i]!) nearIdx[nearLen++] = i;
    }
  };

  const nx = Math.ceil((max[0] - min[0]) / cell) + 2;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 2;
  const nz = Math.ceil((max[2] - min[2]) / cell) + 2;
  const minX = min[0], minY = min[1], minZ = min[2];
  const nxy = nx * ny;
  const grid = new Float32Array(nx * ny * nz);

  // Skip whole 4x4x4 blocks that are clearly inside or outside.
  const B = 4;
  const reach = cell * B * 0.5 * 1.74 * 1.35;
  const farLimit = reach + cell;
  for (let bz = 0; bz < nz; bz += B) {
    const zEnd = bz + B < nz ? bz + B : nz;
    const mz = minZ + (bz + B * 0.5) * cell;
    for (let by = 0; by < ny; by += B) {
      const yEnd = by + B < ny ? by + B : ny;
      const my = minY + (by + B * 0.5) * cell;
      for (let bx = 0; bx < nx; bx += B) {
        const xEnd = bx + B < nx ? bx + B : nx;
        const mx = minX + (bx + B * 0.5) * cell;
        focus(mx, my, mz, reach);
        const mid = field(mx, my, mz);
        if (Math.abs(mid) > farLimit) {
          for (let z = bz; z < zEnd; z++) {
            const zOff = z * nxy;
            for (let y = by; y < yEnd; y++) {
              const row = zOff + y * nx;
              grid.fill(mid, row + bx, row + xEnd);
            }
          }
        } else {
          for (let z = bz; z < zEnd; z++) {
            const wz = minZ + z * cell;
            const zOff = z * nxy;
            for (let y = by; y < yEnd; y++) {
              const wy = minY + y * cell;
              const row = zOff + y * nx;
              for (let x = bx; x < xEnd; x++) {
                grid[row + x] = field(minX + x * cell, wy, wz);
              }
            }
          }
        }
      }
    }
  }

  const positions: number[] = [];
  const index: number[] = [];
  const cells = new Int32Array(nx * ny * nz).fill(-1);
  const corner = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++) {
    const z0 = z * nxy;
    const z1 = z0 + nxy;
    for (let y = 0; y < ny - 1; y++) {
      const y0 = y * nx;
      const y1 = y0 + nx;
      for (let x = 0; x < nx - 1; x++) {
        const c0 = grid[z0 + y0 + x]!;
        const c1 = grid[z0 + y0 + x + 1]!;
        const c2 = grid[z0 + y1 + x]!;
        const c3 = grid[z0 + y1 + x + 1]!;
        const c4 = grid[z1 + y0 + x]!;
        const c5 = grid[z1 + y0 + x + 1]!;
        const c6 = grid[z1 + y1 + x]!;
        const c7 = grid[z1 + y1 + x + 1]!;
        const mask =
          (c0 < 0 ? 1 : 0) | (c1 < 0 ? 2 : 0) | (c2 < 0 ? 4 : 0) | (c3 < 0 ? 8 : 0) |
          (c4 < 0 ? 16 : 0) | (c5 < 0 ? 32 : 0) | (c6 < 0 ? 64 : 0) | (c7 < 0 ? 128 : 0);
        if (mask === 0 || mask === 255) continue;
        corner[0] = c0; corner[1] = c1; corner[2] = c2; corner[3] = c3;
        corner[4] = c4; corner[5] = c5; corner[6] = c6; corner[7] = c7;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (let ei = 0; ei < 12; ei++) {
          const edge = EDGES[ei]!;
          const a = edge[0], b = edge[1];
          const va = corner[a]!, vb = corner[b]!;
          if ((va < 0) === (vb < 0)) continue;
          const t = va / (va - vb);
          sx += (a & 1) + ((b & 1) - (a & 1)) * t;
          sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          n++;
        }
        cells[z0 + y0 + x] = positions.length / 3;
        const invN = 1 / n;
        positions.push(
          minX + (x + sx * invN) * cell,
          minY + (y + sy * invN) * cell,
          minZ + (z + sz * invN) * cell,
        );
      }
    }
  }

  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let z = 1; z < nz - 1; z++) {
    const zOff = z * nxy;
    const zPrev = zOff - nxy;
    for (let y = 1; y < ny - 1; y++) {
      const yOff = y * nx;
      const yPrev = yOff - nx;
      for (let x = 1; x < nx - 1; x++) {
        const cur = zOff + yOff + x;
        const inside = grid[cur]! < 0;
        if (inside !== grid[cur + 1]! < 0)
          quad(cells[zPrev + yPrev + x]!, cells[zPrev + yOff + x]!, cells[cur]!, cells[zOff + yPrev + x]!, !inside);
        if (inside !== grid[cur + nx]! < 0)
          quad(cells[zPrev + yOff + x - 1]!, cells[zOff + yOff + x - 1]!, cells[cur]!, cells[zPrev + yOff + x]!, !inside);
        if (inside !== grid[cur + nxy]! < 0)
          quad(cells[zOff + yPrev + x - 1]!, cells[zOff + yPrev + x]!, cells[cur]!, cells[zOff + yOff + x - 1]!, !inside);
      }
    }
  }

  const total = positions.length / 3;
  const position = new Float32Array(positions);
  const normal = new Float32Array(total * 3);
  const color = new Float32Array(total * 3);
  const e = cell * 0.4;
  const halfCell = cell * 0.5;
  const minK = cell * 0.6;
  const near = cell * 2.5;
  const wide = cell * 7;
  const invNear = 1 / near;
  const invWide = 1 / wide;
  const focusRad = cell * 7.5;

  for (let i = 0; i < total; i++) {
    const i3 = i * 3;
    let x = position[i3]!;
    let y = position[i3 + 1]!;
    let z = position[i3 + 2]!;
    focus(x, y, z, focusRad);
    // 4-tap tetrahedron gradient (pass 0 pulls onto surface, pass 1 computes final normal).
    let gx = 0, gy = 0, gz = 0;
    for (let pass = 0; pass < 2; pass++) {
      const f1 = field(x + e, y - e, z - e);
      const f2 = field(x - e, y - e, z + e);
      const f3 = field(x - e, y + e, z - e);
      const f4 = field(x + e, y + e, z + e);
      gx = f1 - f2 - f3 + f4;
      gy = -f1 - f2 + f3 + f4;
      gz = -f1 + f2 - f3 + f4;
      const len = hypot(gx, gy, gz) || 1;
      gx /= len;
      gy /= len;
      gz /= len;
      if (pass === 0) {
        const f0 = field(x, y, z);
        const pull = f0 < -halfCell ? -halfCell : f0 > halfCell ? halfCell : f0;
        x -= gx * pull;
        y -= gy * pull;
        z -= gz * pull;
      }
    }
    position[i3] = x;
    position[i3 + 1] = y;
    position[i3 + 2] = z;
    normal[i3] = gx;
    normal[i3 + 1] = gy;
    normal[i3 + 2] = gz;

    let d = 1e9;
    let r = 1, g = 1, b = 1;
    // `nearIdx` stays in ascending original lump order and covers radius 7.5*cell >> minK.
    for (let ni = 0; ni < nearLen; ni++) {
      const l = nearIdx[ni]!;
      const v = fns[l]!(x, y, z);
      const k = melts[l]! > minK ? melts[l]! : minK;
      let mix: number;
      if (cuts[l]) {
        const raw = 1 - Math.abs(v) / k;
        mix = raw > 0 ? raw : 0;
        if (-v > d) d = -v;
      } else {
        const ad = Math.abs(d - v);
        const h = ad < k ? (k - ad) / k : 0;
        mix = v < d ? 1 - h * h * 0.5 : h * h * 0.5;
        d = (d < v ? d : v) - h * h * k * 0.25;
      }
      r += (paintsR[l]! - r) * mix;
      g += (paintsG[l]! - g) * mix;
      b += (paintsB[l]! - b) * mix;
    }
    const o1 = field(x + gx * near, y + gy * near, z + gz * near) * invNear;
    const o2 = field(x + gx * wide, y + gy * wide, z + gz * wide) * invWide;
    const c1 = o1 < 0 ? 0 : o1 > 1 ? 1 : o1;
    const c2 = o2 < 0 ? 0 : o2 > 1 ? 1 : o2;
    const shade = 1 - crease * (1 - 0.5 * (c1 + c2));
    color[i3] = r * shade;
    color[i3 + 1] = g * shade;
    color[i3 + 2] = b * shade;
  }

  return { position, normal, color, index: Uint32Array.from(index) };
}
