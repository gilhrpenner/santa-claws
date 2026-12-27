// Synthesize each small mono sample once. Playback, pitch bends, envelopes and
// mixing run on the audio clock, even if a WebGL frame takes a long time.
const rate = 32000;
const tau = 2 * Math.PI;
export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export class Sample {
  readonly data: Float32Array<ArrayBuffer>;

  constructor(seconds: number) {
    this.data = new Float32Array(Math.round(seconds * rate));
  }

  buffer(context: BaseAudioContext) {
    const buffer = context.createBuffer(1, this.data.length, rate);
    buffer.copyToChannel(this.data, 0);
    return buffer;
  }

  // Write through the end of a loop. The next downbeat gets the previous
  // bar's ringing bells, with no extra beat, silence or crossfade.
  add(at: number, length: number, sample: (t: number, u: number) => number) {
    const start = Math.round(at * rate);
    const n = Math.round(length * rate);
    const { data } = this;
    let to = start % data.length;
    for (let i = 0; i < n; i++) {
      data[to] += sample(i / rate, i / n);
      if (++to === data.length) to = 0;
    }
  }

  tone(at: number, length: number, from: number, volume: number, to = from, attack = 0.005) {
    let phase = 0;
    let step = (tau * from) / rate;
    const bend = (to / from) ** (1 / (length * rate));
    this.add(at, length, (t, u) => {
      phase += step;
      step *= bend;
      const left = 1 - u;
      return volume * Math.sin(phase) * Math.min(1, t / attack) * left * left * left;
    });
  }

  /** Something hard is hit: each partial of `[hertz, volume, seconds]` rings and dies on its own. */
  strike(at: number, volume: number, partials: readonly (readonly [number, number, number])[], pitch = 1) {
    for (const [f, loud, fade] of partials)
      this.add(
        at,
        fade * 6,
        (t, u) =>
          volume * loud * Math.sin(tau * f * pitch * t) * Math.exp(-t / fade) * Math.min(1, t / 0.0005) *
          Math.min(1, (1 - u) * 6),
      );
  }

  /** Rushing air that loops without a seam: many quiet tones with whole cycles. */
  air(low: number, high: number, volume: number) {
    let seed = 40503;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const seconds = this.data.length / rate;
    const count = 80;
    for (let i = 0; i < count; i++) {
      const f = Math.round((low + (high - low) * random() ** 1.6) * seconds) / seconds;
      const start = random() * tau;
      const step = (tau * f) / rate;
      // Each sample follows from the two before it, far cheaper than a sine each.
      const turn = 2 * Math.cos(step);
      let last = (volume / Math.sqrt(count)) * Math.sin(start - step);
      let next = (volume / Math.sqrt(count)) * Math.sin(start);
      for (let n = 0; n < this.data.length; n++) {
        this.data[n] += next;
        [last, next] = [next, turn * next - last];
      }
    }
  }

  // Celesta tine, a slightly sharp second partial and a short metallic strike.
  bell(at: number, note: number, volume: number, length = 0.74) {
    const f = hz(note);
    this.tone(at, length, f, volume);
    this.tone(at, length * 0.56, f * 2.012, volume * 0.27);
    this.tone(at, length * 0.24, f * 3.91, volume * 0.095);
  }

  brush(at: number, length: number, volume: number, attack = 0.01) {
    // A band of soft, seeded noise. Never consume randomness from the game.
    let seed = 7241;
    let low = 0;
    let high = 0;
    this.add(at, length, (t, u) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      low += (seed / 2 ** 31 - low) * 0.46;
      high += (low - high) * 0.14;
      return volume * (low - high) * Math.min(1, t / attack) * (1 - u) ** 2;
    });
  }
}
