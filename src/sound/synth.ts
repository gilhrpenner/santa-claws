// Synthesize each small mono sample once. Playback, pitch bends, envelopes and
// mixing run on the audio clock, even if a WebGL frame takes a long time.
const rate = 24000;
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
    for (let i = 0; i < n; i++) {
      this.data[(start + i) % this.data.length] += sample(i / rate, i / n);
    }
  }

  tone(at: number, length: number, from: number, volume: number, to = from, attack = 0.005) {
    let phase = 0;
    let step = (tau * from) / rate;
    const bend = (to / from) ** (1 / (length * rate));
    this.add(at, length, (t, u) => {
      phase += step;
      step *= bend;
      return volume * Math.sin(phase) * Math.min(1, t / attack) * (1 - u) ** 3;
    });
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
