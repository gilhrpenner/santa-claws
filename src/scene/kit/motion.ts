export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (lo: number, hi: number, v: number) => {
  const t = clamp((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent approach. `rate` is roughly how many times a second the gap closes. */
export const ease = (from: number, to: number, rate: number, dt: number) =>
  to + (from - to) * Math.exp(-rate * dt);
export const easeOutBack = (t: number, over = 1.7) => {
  const u = clamp(t) - 1;
  return 1 + (over + 1) * u * u * u + over * u * u;
};
export const bounceOut = (t: number) => {
  const n = 7.5625;
  if (t < 1 / 2.75) return n * t * t;
  if (t < 2 / 2.75) return n * (t -= 1.5 / 2.75) * t + 0.75;
  if (t < 2.5 / 2.75) return n * (t -= 2.25 / 2.75) * t + 0.9375;
  return n * (t -= 2.625 / 2.75) * t + 0.984375;
};
/** Repeatable random numbers, so the set dressing is the same every visit. */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A bouncy number. */
export class Spring {
  v = 0;
  constructor(
    public x = 0,
    public stiffness = 120,
    public damping = 12,
  ) {}
  step(target: number, dt: number) {
    const n = Math.max(1, Math.ceil(dt * 120));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (this.stiffness * (target - this.x) - this.damping * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}
