import { SLOTS } from "./contract";
import { seeded } from "./geometry";

export const MAX_FILLERS = 40;
/** Top of the cabinet base, shared by the tray, resting capsules and collisions. */
export const BED_Y = 0.04;
export const INNER_X = 6;
export const INNER_Z = 4.35;
export const WALL_X = INNER_X + 0.26;
export const WALL_Z = INNER_Z + 0.34;
export const GUARD = { x: -0.92, z: 0.92, height: 2.08 } as const;

export const RADIUS = 0.8;
/** The big ball in the middle. It also stands in for a jackpot ball from an unknown slot. */
export const CENTRE = 7;
const radius = (slot: number) => (slot === CENTRE ? RADIUS * 1.2 : RADIUS);

export type Sphere = { x: number; y: number; z: number; r: number };
/** One filling of the machine. The numbered presents come first in `spheres`. */
export type Pile = {
  seats: readonly Sphere[];
  heap: readonly Sphere[];
  spheres: readonly Sphere[];
};

const snap = (n: number) => Math.round(n * 1024) / 1024;
const floorBall = (x: number, z: number, r = RADIUS): Sphere => ({
  x,
  y: BED_Y + r,
  z,
  r,
});

const apart = (a: Sphere, b: Sphere) =>
  (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 >= (a.r + b.r) ** 2;

const clear = ({ x, z, r }: Sphere) =>
  Math.abs(x) + r <= WALL_X &&
  Math.abs(z) + r <= WALL_Z &&
  (x - r >= GUARD.x + 0.06 || z + r <= GUARD.z - 0.06);

/** A prize sits on the bed or directly on a full-size, permanent capsule. */
function stack(x: number, z: number, slot: number, raised: boolean) {
  const seat = floorBall(x, z, radius(slot));
  if (!raised) return [seat];
  const base = floorBall(x, z);
  seat.y = base.y + base.r + seat.r;
  return [seat, base];
}

/** Keep the outer rows close to the glass, leaving the prize chute open. */
function pack(seats: Sphere[], supports: Sphere[], random: () => number): Pile {
  const all = [...seats, ...supports];
  const heap: Sphere[] = [];
  function edge(x: number, z: number) {
    for (let i = 0; i < 32; i++) {
      const ball = floorBall(snap(x + (random() - 0.5) * 0.35), snap(z + (random() - 0.5) * 0.35));
      if (!clear(ball) || !all.every((b) => apart(ball, b))) continue;
      heap.push(ball);
      all.push(ball);
      return;
    }
  }
  // The front row comes first, where the logos are easiest to read.
  for (let i = 0; i <= 3; i++) edge(1.74 * i, 3.8);
  for (let i = -3; i <= 3; i++) edge(1.74 * i, -3.8);
  for (const z of [-2, 0, 2]) {
    edge(5.22, z);
    if (z <= 0) edge(-5.22, z);
  }

  heap.push(...supports);

  // Upper shells rest in hollows between three permanent lower shells.
  // Removing a prize can never take away one of their supports.
  const base = heap.slice();
  for (let i = 0; i < base.length && heap.length < MAX_FILLERS; i++) {
    const a = base[i]!;
    const near = base.slice(i + 1).filter((b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < 8.5);
    for (let j = 0; j < near.length; j++)
      for (const c of near.slice(j + 1)) {
        const b = near[j]!;
        if ((b.x - c.x) ** 2 + (b.z - c.z) ** 2 > 8.5) continue;
        const ball = pocket(a, b, c, RADIUS);
        if (!ball || !clear(ball) || heap.length >= MAX_FILLERS) continue;
        const { x, y, z, r } = ball;
        if (y < BED_Y + r || !heap.every((p) => apart(p, ball))) continue;
        // Leave a clear vertical path for every prize.
        if (seats.some((p) => (x - p.x) ** 2 + (z - p.z) ** 2 + Math.max(0, p.y - y) ** 2 < (p.r + r) ** 2))
          continue;
        heap.push(ball);
      }
  }
  return { seats, heap, spheres: [...seats, ...heap] };
}

/** Turns without a seed still use the original numbered landing coordinates. */
function fixed(): Pile {
  const seats: Sphere[] = [];
  const heap: Sphere[] = [];
  for (const [i, { x, z }] of SLOTS.entries()) {
    const [seat, base] = stack(x, z, i, [0, 1, 3, 4, 6, 8, 9, 12].includes(i));
    if (base) {
      // The large centre shell needs an extra finger's width on both sides.
      if (i === 6 || i === 8) {
        base.x += Math.sign(x) * 0.08;
        seat.y = base.y + Math.sqrt((seat.r + base.r) ** 2 - (base.x - x) ** 2);
      }
      heap.push(base);
    }
    seats.push(seat);
  }
  return pack(seats, heap, seeded(1225));
}

export const standard = fixed();

const within = (home: number, wander: number, edge: number, t: number) => {
  const low = Math.max(-edge, home - wander);
  return snap(low + (Math.min(edge, home + wander) - low) * t);
};

/** Deal high and low prizes over the flat bed, leaving space for the claw. */
export function fill(random: () => number): Pile | null {
  const seats: Sphere[] = [];
  const heap: Sphere[] = [];
  const raised = SLOTS.map((_, i) => i < 8);
  for (let i = raised.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [raised[i], raised[j]] = [raised[j]!, raised[i]!];
  }
  function place(i: number) {
    const { x, z } = SLOTS[i]!;
    for (let n = 0; n < 20; n++) {
      const next = stack(within(x, 0.36, 3.46, random()), within(z, 0.38, 2.18, random()), i, raised[i]!);
      if (next.some((a) => !clear(a) || heap.some((b) => !apart(a, b)) || seats.some((b) => !apart(a, b))))
        continue;
      const [seat, base] = next;
      seats[i] = seat;
      if (base) heap.push(base);
      return true;
    }
    return false;
  }

  // Place each row from the inside out. A bad fit near the glass only
  // requires re-dealing that row, leaving the others undisturbed.
  for (const row of [
    [2, 1, 3, 0, 4],
    [7, 6, 8, 5, 9],
    [11, 10, 12],
  ]) {
    const start = heap.length;
    const lower = seats.length;
    let complete = false;
    for (let attempt = 0; attempt < 16 && !complete; attempt++) {
      heap.length = start;
      seats.length = lower;
      complete = row.every(place);
    }
    if (!complete) return null;
  }
  return pack(seats, heap, random);
}

// Intersect the three contact spheres in a local orthonormal frame. The
// centre of mass must project inside the support triangle or it rolls off.
function pocket(a: Sphere, b: Sphere, c: Sphere, r: number): Sphere | null {
  const bx = b.x - a.x,
    by = b.y - a.y,
    bz = b.z - a.z;
  const cx = c.x - a.x,
    cy = c.y - a.y,
    cz = c.z - a.z;
  const det = bx * cz - bz * cx;
  if (Math.abs(det) < 0.15) return null;
  const d = Math.sqrt(bx * bx + by * by + bz * bz);
  const ex = bx / d,
    ey = by / d,
    ez = bz / d;
  const u = cx * ex + cy * ey + cz * ez;
  const v = Math.sqrt(Math.max(0, cx * cx + cy * cy + cz * cz - u * u));
  const fx = (cx - u * ex) / v,
    fy = (cy - u * ey) / v,
    fz = (cz - u * ez) / v;
  const ra = (a.r + r) ** 2;
  const s = (ra - (b.r + r) ** 2 + d * d) / (2 * d);
  const t = (ra - (c.r + r) ** 2 + u * u + v * v - 2 * u * s) / (2 * v);
  if (ra <= s * s + t * t) return null;
  const h = -Math.sign(det) * Math.sqrt(ra - s * s - t * t);
  const dx = s * ex + t * fx + h * (ey * fz - ez * fy);
  const dz = s * ez + t * fz + h * (ex * fy - ey * fx);
  const wb = (dx * cz - dz * cx) / det,
    wc = (dz * bx - dx * bz) / det;
  if (Math.min(wb, wc, 1 - wb - wc) < 0.025) return null;
  const y = a.y + s * ey + t * fy + h * (ez * fx - ex * fz);
  if (y < Math.max(a.y, b.y, c.y) + 0.2) return null;
  return { x: snap(a.x + dx), y: snap(y + 0.003), z: snap(a.z + dz), r };
}
