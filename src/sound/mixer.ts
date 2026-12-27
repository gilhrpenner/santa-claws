import { effect, loops, type Cue, type Loop, type Sound } from "./effects";
import type { Frame, Motion } from "./events";
import { music } from "./music";

export type Mode = "solo" | "voice" | "room";
// About -27 dB for pre-turn ticks and settled payoffs. The offline test
// feeds the sum of three speakers into the game's 20 ms detector.
export const quietGain = 0.045;

// Room peers can be listening even on a keys-only laptop. Don't try to
// squeeze sound into pauses between words. Leave the whole input window
// silent, including the very start of the flight while mics disarm.
export function mixLevel(mode: Mode, { state, seconds, summary }: Frame) {
  if (mode === "solo") return 1;
  if (mode === "room" && seconds && seconds < 0) return quietGain;
  if (
    summary ||
    [
      "grabbing",
      "lifting",
      "carrying",
      "dropping",
      "unwrapping",
      "deciding",
      "slipped",
      "snatched",
      "coal",
    ].includes(state.phase)
  )
    return quietGain;
  return 0;
}

type Voice = { source: AudioBufferSourceNode; gain: GainNode };
type Track = Sound | "music";

export class Mixer {
  private readonly buffers = new Map<Track, AudioBuffer>();
  private readonly voices = new Set<Voice>();
  private readonly beds = new Map<Loop | "music", Voice>();
  private readonly output: BiquadFilterNode;
  private level = 0;

  constructor(private context: BaseAudioContext) {
    this.output = context.createBiquadFilter();
    this.output.type = "highpass";
    this.output.frequency.value = 55;
    this.output.Q.value = -3;
    this.output.connect(context.destination);
  }

  get active() {
    return this.voices.size;
  }

  private start(name: Track, volume: number, loop: boolean, at: number) {
    const ctx = this.context;
    let buffer = this.buffers.get(name);
    if (!buffer) {
      buffer = (name === "music" ? music() : effect(name)).buffer(ctx);
      this.buffers.set(name, buffer);
    }
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    const voice = { source, gain };
    this.voices.add(voice);
    source.buffer = buffer;
    source.loop = loop;
    gain.gain.value = volume;
    source.connect(gain).connect(this.output);
    source.onended = () => this.release(voice);
    source.start(at);
    return voice;
  }

  private release(voice: Voice) {
    voice.source.onended = null;
    voice.source.disconnect();
    voice.gain.disconnect();
    this.voices.delete(voice);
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
    const melody = this.beds.get("music")?.gain.gain;
    if (melody && !["tick", "push", "carry", "lift"].includes(cue)) {
      melody.cancelScheduledValues(at);
      melody.setTargetAtTime(0.24, at, 0.022);
      melody.setTargetAtTime(1, at + (cue === "winner" ? 1.6 : 0.55), 0.24);
    }
    this.start(cue, volume, false, at);
  }

  move(motion: Motion, at = this.context.currentTime) {
    for (const name of loops) {
      const amount = motion[name] ?? 0;
      const volume = amount < 0.04 ? 0 : 0.38 + amount * 0.62;
      const pitch = name === "risk" ? 0.75 + amount * 0.7 : 0.74 + amount;
      this.bed(name, volume, pitch, at);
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

  update(level: number, cues: Cue[], motion: Motion) {
    if (this.level !== level) {
      this.clear();
      this.level = level;
      this.music(level === 1);
    }
    if (!level) return;
    if (level === 1) this.move(motion);
    for (const cue of cues) this.play(cue, level);
  }

  // Disconnect immediately too. A suspended context may never deliver ended.
  clear() {
    for (const voice of this.voices) {
      voice.source.stop();
      this.release(voice);
    }
    this.beds.clear();
    this.level = 0;
  }

  dispose() {
    this.clear();
    this.output.disconnect();
    this.buffers.clear();
  }
}
