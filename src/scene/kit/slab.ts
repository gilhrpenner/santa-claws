import { BufferAttribute, BufferGeometry, Color, type ColorRepresentation } from "three";

type P = readonly [inset: number, y: number];

/** Rounds the corners of an outline, so every moulded edge catches a highlight. */
export function fillet(points: readonly P[], radius: number, steps = 4): P[] {
  const out: P[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const la = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const r = Math.min(radius, la * 0.48, lc * 0.48);
    const from: P = [b[0] + ((a[0] - b[0]) / la) * r, b[1] + ((a[1] - b[1]) / la) * r];
    const to: P = [b[0] + ((c[0] - b[0]) / lc) * r, b[1] + ((c[1] - b[1]) / lc) * r];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      out.push([u * u * from[0] + 2 * u * t * b[0] + t * t * to[0], u * u * from[1] + 2 * u * t * b[1] + t * t * to[1]]);
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

/**
 * A moulded slab: a rounded rectangle, `w` by `d`, swept up a profile of insets and heights.
 * Roofs, belts, posts and trays are all this one shape.
 */
export function slab(
  w: number, d: number, corner: number, profile: readonly P[],
  { cap = true, color = "#fff", turns = 6 }: { cap?: boolean; color?: ColorRepresentation; turns?: number } = {},
): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const ringSize = 4 * (turns + 1);
  profile.forEach(([inset, y], i) => {
    const before = profile[Math.max(0, i - 1)]!;
    const after = profile[Math.min(profile.length - 1, i + 1)]!;
    // Average the two neighbouring slopes, each by its direction only.
    let up = 0;
    let out = 0;
    for (const [a, b] of [[before, profile[i]!], [profile[i]!, after]] as const) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      up += (b[0] - a[0]) / len;
      out += (b[1] - a[1]) / len;
    }
    const len = Math.hypot(up, out) || 1;
    const r = Math.max(0.02, corner - inset);
    const hw = w / 2 - inset - r;
    const hd = d / 2 - inset - r;
    for (let c = 0; c < 4; c++) {
      const cx = c === 0 || c === 3 ? hw : -hw;
      const cz = c < 2 ? hd : -hd;
      for (let s = 0; s <= turns; s++) {
        const a = ((c + s / turns) * Math.PI) / 2;
        const nx = Math.cos(a);
        const nz = Math.sin(a);
        position.push(cx + nx * r, y, cz + nz * r);
        normal.push((nx * out) / len, up / len, (nz * out) / len);
      }
    }
    if (i === 0) return;
    for (let j = 0; j < ringSize; j++) {
      const k = (j + 1) % ringSize;
      const lower = (i - 1) * ringSize;
      const upper = i * ringSize;
      index.push(lower + j, upper + j, lower + k, lower + k, upper + j, upper + k);
    }
  });
  if (cap) {
    const start = position.length / 3;
    const last = (profile.length - 1) * ringSize;
    const y = profile[profile.length - 1]![1];
    position.push(0, y, 0);
    normal.push(0, 1, 0);
    for (let j = 0; j < ringSize; j++) {
      position.push(position[(last + j) * 3]!, y, position[(last + j) * 3 + 2]!);
      normal.push(0, 1, 0);
    }
    for (let j = 0; j < ringSize; j++) index.push(start, start + 1 + ((j + 1) % ringSize), start + 1 + j);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normal), 3));
  const tint = new Color(color);
  const colors = new Float32Array(position.length);
  for (let i = 0; i < colors.length; i += 3) colors.set([tint.r, tint.g, tint.b], i);
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setIndex(index);
  return geometry;
}
