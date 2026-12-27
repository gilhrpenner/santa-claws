import { cues, effect, loops, type Cue, type Loop, type Sound } from "./effects";
import type { Frame, Motion, Strike } from "./events";
import { music } from "./music";

export type Mode = "solo" | "voice" | "room";
// While mics listen, the detector also ignores what this output sends their way, see `spill`.
/** Several speakers near several open mics. The offline test sums three of them. */
export const quietGain = 0.045;
/** One player, one speaker, one open mic. */
export const liveGain = 0.2;
/** Everybody's mic is closed, but a room has many speakers. */
export const roomGain = 0.5;

export function mixLevel(mode: Mode, { state }: Frame) {
  if (mode === "solo") return 1;
  // Everybody aims at a different moment, so some mic in the room is always listening.
  if (mode === "room") return quietGain;
  const listening = state.phase === "aiming" || state.phase === "risking";
  return listening ? liveGain : 1;
}

type Voice = { source: AudioBufferSourceNode; gain: GainNode; pan?: StereoPannerNode };
type Track = Sound | "music";
// The slow ones first, long before anybody plays.
const tracks: Track[] = ["music", "jackpot", "winner", ...loops, ...cues];

/** Most sounds at once, and most balls among them. */
const VOICES = 26;
const STRIKES = 10;
/** Keep rapid landings distinct and discard crowded hits without delaying them. */
const APART = 0.065;

/** The inside of a glass cabinet: short, bright, and gone in a third of a second. */
function cabinet(context: BaseAudioContext) {
  const { sampleRate } = context;
  const length = Math.round(0.34 * sampleRate);
  const buffer = context.createBuffer(2, length, sampleRate);
  let seed = 90211;
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let low = 0;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      low += (seed / 2 ** 31 - low) * 0.42;
      const t = i / sampleRate;
      data[i] = t < 0.004 ? 0 : low * Math.exp(-t / 0.062) * (1 - i / length);
    }
  }
  return buffer;
}

export class Mixer {
  private readonly buffers = new Map<Track, AudioBuffer>();
  private readonly voices = new Set<Voice>();
  private readonly beds = new Map<Loop | "music", Voice>();
  private readonly strikes = new Set<Voice>();
  private readonly fader: GainNode;
  private readonly output: BiquadFilterNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly wet: GainNode;
  private readonly meter: AnalyserNode;
  private readonly wave: Float32Array<ArrayBuffer>;
  private echo?: ConvolverNode;
  private impulse?: AudioBuffer;
  private level = 0;
  private struck = -1;
  private turn = 0;

  constructor(private context: BaseAudioContext) {
    this.fader = context.createGain();
    this.output = context.createBiquadFilter();
    this.output.type = "highpass";
    this.output.frequency.value = 55;
    this.output.Q.value = -3;
    this.wet = context.createGain();
    this.wet.gain.value = 0.5;
    this.limiter = context.createDynamicsCompressor();
    this.limiter.threshold.value = -13;
    this.limiter.knee.value = 9;
    this.limiter.ratio.value = 11;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.14;
    this.meter = context.createAnalyser();
    this.meter.fftSize = 2048;
    this.wave = new Float32Array(this.meter.fftSize);
    this.fader.connect(this.output);
    this.output.connect(this.limiter);
    this.wet.connect(this.limiter);
    this.limiter.connect(this.meter);
    // Silence only the speakers in Playwright. Keep the meter and offline renders live.
    if (import.meta.env.DEV && import.meta.env.VITE_PLAYWRIGHT_SILENT === "1" && context instanceof AudioContext) {
      const silent = context.createGain();
      silent.gain.value = 0;
      this.meter.connect(silent).connect(context.destination);
    } else {
      this.meter.connect(context.destination);
    }
  }

  get active() {
    return this.voices.size;
  }

  /** How loud the game is right now, in decibels below full scale. */
  get loudness() {
    if (!this.voices.size) return -Infinity;
    this.meter.getFloatTimeDomainData(this.wave);
    let energy = 0;
    for (const x of this.wave) energy += x * x;
    return 10 * Math.log10(Math.max(1e-12, energy / this.wave.length));
  }

  private sample(name: Track) {
    let buffer = this.buffers.get(name);
    if (!buffer) {
      buffer = (name === "music" ? music() : effect(name)).buffer(this.context);
      this.buffers.set(name, buffer);
    }
    return buffer;
  }

  /** Builds one more sound ahead of time. False once they are all there. */
  prepare() {
    const next = tracks.find((name) => !this.buffers.has(name));
    if (next) this.sample(next);
    return !!next;
  }

  private start(name: Track | AudioBuffer, volume: number, loop: boolean, at: number, rate = 1, side?: number, offset = 0) {
    const ctx = this.context;
    if (!this.echo) {
      this.echo = ctx.createConvolver();
      this.echo.buffer = this.impulse ??= cabinet(ctx);
      this.output.connect(this.echo).connect(this.wet);
    }
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    const voice: Voice = { source, gain };
    this.voices.add(voice);
    source.buffer = typeof name === "string" ? this.sample(name) : name;
    source.loop = loop;
    source.playbackRate.value = rate;
    gain.gain.value = volume;
    source.connect(gain);
    if (side === undefined) gain.connect(this.fader);
    else {
      voice.pan = ctx.createStereoPanner();
      voice.pan.pan.value = side;
      gain.connect(voice.pan).connect(this.fader);
    }
    source.onended = () => this.release(voice);
    source.start(at, offset);
    return voice;
  }

  private release(voice: Voice) {
    voice.source.onended = null;
    voice.source.disconnect();
    voice.gain.disconnect();
    voice.pan?.disconnect();
    this.voices.delete(voice);
    this.strikes.delete(voice);
  }

  private bed(name: Loop | "music", volume: number, rate = 1, at = this.context.currentTime) {
    let voice = this.beds.get(name);
    if (!volume) {
      if (voice) {
        voice.gain.gain.setTargetAtTime(0, at, 0.013);
        voice.source.stop(at + 0.08);
        this.beds.delete(name);
      }
      return;
    }
    if (!voice) {
      voice = this.start(name, 0, true, at);
      this.beds.set(name, voice);
    }
    voice.gain.gain.setTargetAtTime(volume, at, 0.028);
    voice.source.playbackRate.setTargetAtTime(rate, at, 0.035);
  }

  music(on: boolean, at = this.context.currentTime) {
    if (on !== this.beds.has("music")) this.bed("music", on ? 1 : 0, 1, at);
  }

  play(cue: Cue, volume = 1, at = this.context.currentTime) {
    if (this.voices.size >= VOICES) return;
    const melody = this.beds.get("music")?.gain.gain;
    if (melody && !["tick", "push", "carry", "lift"].includes(cue)) {
      melody.cancelScheduledValues(at);
      melody.setTargetAtTime(0.24, at, 0.022);
      melody.setTargetAtTime(1, at + (cue === "winner" ? 1.6 : 0.55), 0.24);
    }
    this.start(cue, volume, false, at);
  }

  /** A recorded voice, from `offset` seconds in. Anything that clears the mixer ends it. */
  speak(recording: AudioBuffer, volume = 1, offset = 0, at = this.context.currentTime) {
    const voice = this.start(recording, offset ? 0 : volume, false, at, 1, undefined, offset);
    if (offset) voice.gain.gain.setTargetAtTime(volume, at, 0.008);
    const playing = () => this.voices.has(voice);
    const stop = () => {
      if (!playing()) return;
      const now = this.context.currentTime;
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setTargetAtTime(0, now, 0.01);
      voice.source.stop(now + 0.05);
    };
    return { playing, stop };
  }

  /** One knock, as hard and as far to the side as it looks. No two sound quite the same. */
  strike({ cue, power, side }: Strike, volume = 1, at = this.context.currentTime) {
    const big = cue === "glass" || cue === "rail";
    if (this.voices.size >= VOICES || (!big && (this.strikes.size >= STRIKES || at - this.struck < APART))) return;
    if (!big) this.struck = at;
    const rate = (big ? 1.08 : 1.2) - (big ? 0.16 : 0.3) * power + 0.035 * ((this.turn++ * 5) % 7);
    const voice = this.start(cue, volume * (0.12 + 0.88 * power ** 1.3), false, at, rate, side * 0.7);
    if (!big) this.strikes.add(voice);
  }

  move(motion: Motion, at = this.context.currentTime, level = 1) {
    for (const name of loops) {
      const amount = motion[name] ?? 0;
      const volume = amount < 0.04 ? 0 : name === "swing" ? amount ** 1.4 : 0.38 + amount * 0.62;
      const pitch = name === "risk" ? 0.75 + amount * 0.7 : 0.74 + amount * (name === "swing" ? 0.6 : 1);
      this.bed(name, volume * level, pitch, at);
    }
  }

  preview(name: Sound) {
    const at = this.context.currentTime;
    // A rapid tour of the soundboard should not pile up loud transients.
    for (const voice of this.voices) {
      if (voice === this.beds.get("music")) continue;
      voice.gain.gain.cancelScheduledValues(at);
      voice.gain.gain.setTargetAtTime(0, at, 0.009);
      voice.source.stop(at + 0.05);
    }
    if (!loops.some((loop) => loop === name)) return this.play(name as Cue);
    this.move({ [name]: 0.3 }, at);
    this.move({ [name]: 0.85 }, at + 0.42);
    this.move({}, at + 1.2);
  }

  update(
    level: number,
    { cues = [], motion = {}, strikes = [], music = false, yelling = false }: Partial<SoundFrame>,
  ) {
    // A mic opens, so whatever still rings has to stop.
    if (level < this.level) this.clear();
    this.level = level;
    if (!level) return;
    this.fader.gain.setTargetAtTime(yelling ? 0.35 : 1, this.context.currentTime, 0.03);
    this.music(music);
    this.move(motion, this.context.currentTime, level);
    for (const cue of cues) this.play(cue, level);
    // The hardest knocks first, in case there are too many.
    const loudest = [...strikes].sort((a, b) => b.power - a.power);
    for (const strike of loudest.slice(0, 3)) this.strike(strike, level);
  }

  // Disconnect immediately too. A suspended context may never deliver ended.
  clear() {
    for (const voice of this.voices) {
      voice.source.stop();
      this.release(voice);
    }
    this.beds.clear();
    this.echo?.disconnect();
    if (this.echo) this.output.disconnect(this.echo);
    this.echo = undefined;
    this.level = 0;
    this.struck = -1;
  }

  dispose() {
    this.clear();
    for (const node of [this.fader, this.output, this.wet, this.limiter, this.meter]) node.disconnect();
    this.buffers.clear();
  }
}

export type SoundFrame = {
  cues: Cue[];
  motion: Motion;
  strikes: Strike[];
  music: boolean;
  /** This player's own voice is on. The game steps back for it. */
  yelling: boolean;
};
