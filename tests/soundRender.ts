// Executed in the browser by sound.spec.ts. Only aggregate numbers leave
// the page. The graph and detector are the same ones used during a game.
import { liveGain, Mixer, quietGain } from "../src/sound/mixer";
import type { Cue } from "../src/sound/effects";
import { CROWD_DB, SPEAKER_DB, SPILL_MS } from "../src/sound/session";
import { defaults, Loudness, type Calibration } from "../src/voice/loudness";
import { createFramer, STEP_MS } from "../src/voice/loudness/frames";
import { loadClip, recording } from "../src/sound/announcer";
import { voiceRange } from "../src/voice/warmUp";

function measure(data: Float32Array) {
  let peak = 0,
    sum = 0,
    energy = 0;
  for (const x of data) {
    peak = Math.max(peak, Math.abs(x));
    sum += x;
    energy += x * x;
  }
  return { peak, dc: sum / data.length, rms: Math.sqrt(energy / data.length) };
}

const rate = 48000;
const db = (x: number) => 20 * Math.log10(Math.max(1e-9, x));

type Listen = {
  speakers: number;
  range: Calibration;
  /** Milliseconds between the output and the mic. */
  delay?: number;
  /** Decibels the page allows for its own output, or none at all. */
  guard?: number;
  /** Somebody speaks this loudly for 300 ms, once a second. */
  voice?: number;
};

/** One mic next to the speakers, without any echo cancellation: -24 dB from each, all in phase. */
function listen(data: Float32Array, { speakers, range, delay = 0, guard, voice }: Listen) {
  const detector = new Loudness(range);
  const spill = speakers * 10 ** (-24 / 20);
  const floor = Math.SQRT2 * 10 ** (range.room / 20);
  const lag = Math.round((delay / 1000) * rate);
  const levels: number[] = [];
  let starts = 0;
  let max = -Infinity;
  let step = 0;
  const read = createFramer(rate, (reading) => {
    if (typeof reading !== "number") return;
    max = Math.max(reading, max);
    const at = Math.round((++step * STEP_MS * rate) / 1000);
    // The analyser's window, held like the page holds it.
    levels.push(db(measure(data.subarray(Math.max(0, at - 2048), at)).rms));
    const other = guard === undefined ? undefined : Math.max(...levels.slice(-SPILL_MS / STEP_MS)) + guard;
    if (detector.step(reading, other).change?.kind === "start") starts++;
  });
  const loud = voice === undefined ? 0 : Math.SQRT2 * 10 ** (voice / 20);
  read(data.map((_, i) => {
    const speaking = loud && i % rate < 0.3 * rate ? loud * Math.sin((2 * Math.PI * 210 * i) / rate) : 0;
    return (i >= lag ? data[i - lag] : 0) * spill + floor * Math.sin((2 * Math.PI * 100 * i) / rate) + speaking;
  }));
  return { starts, max };
}

const sounds: Cue[] = [
  "tick", "push", "shove", "plunge", "land", "grab", "lift", "carry", "drop", "clatter", "doorstep",
  "unwrap", "gold", "jackpot", "miss", "slip", "snatched", "coal", "winner",
];

async function mono(seconds: number, score: (mixer: Mixer) => void) {
  const context = new OfflineAudioContext(1, seconds * rate, rate);
  const mixer = new Mixer(context);
  score(mixer);
  const data = (await context.startRendering()).getChannelData(0);
  mixer.dispose();
  return data;
}

/** Everything that can sound while a mic listens, as busy as it gets. */
const aiming = (level: number) => (mixer: Mixer) => {
  for (let t = 0; t < 7; t++) {
    mixer.move({ motor: 0.9, swing: t % 2, creak: 0.8, windup: 0.9, risk: t % 3 ? 0 : 1 }, t, level);
    mixer.strike({ cue: t % 2 ? "glass" : "rail", power: 1, side: 0 }, level, t + 0.1);
    mixer.play((["push", "shove", "tick"] as const)[t % 3], level, t + 0.35);
  }
  mixer.move({}, 7, level);
};

/** The calls of a race, back to back and over its busiest noise. */
export async function calls() {
  await Promise.all([loadClip("fifteen"), loadClip("over")]);
  const report: Record<string, number[]> = {};
  const ranges = [defaults, voiceRange(-46, -72), voiceRange(-22, -60)];
  for (const [name, level, noise, speakers, guard] of [
    ["one", liveGain, liveGain, 1, SPEAKER_DB],
    ["crowd", liveGain, quietGain, 3, CROWD_DB],
    ["quiet", quietGain, quietGain, 3, CROWD_DB],
  ] as const) {
    const context = new OfflineAudioContext(1, 7 * rate, rate);
    const mixer = new Mixer(context);
    aiming(noise)(mixer);
    mixer.speak(recording("fifteen")!, level, 0, 0.5);
    mixer.speak(recording("over")!, level, 0, 3);
    const data = (await context.startRendering()).getChannelData(0);
    mixer.dispose();
    report[name] = ranges.flatMap((range) =>
      [0, 60, 150].map((delay) => listen(data, { speakers, guard, range, delay }).starts));
    report[name + "Heard"] = ranges.map((range) =>
      listen(data, { speakers, guard, range, delay: 60, voice: range.talk }).starts);
  }
  await loadClip("intro");
  const intro = await mono(7, (mixer) => {
    mixer.speak(recording("intro")!, 1, 0, 0.1);
    for (const at of [3.4, 4.1, 4.8]) mixer.play("count", 1, at);
    mixer.play("go", 1, 5.5);
  });
  // He starts 100 ms in, so the mic opens at 6.1 seconds.
  return { live: report, intro: measure(intro), after: measure(intro.subarray(6.1 * rate)) };
}

export async function render() {
  const mix = await mono(27, (mixer) => {
    mixer.music(true);
    mixer.move({ motor: 0.6, swing: 0.7, creak: 0.6, charge: 0.85, windup: 0.4 }, 1);
    mixer.move({ motor: 1, risk: 1 }, 2);
    mixer.move({}, 3);
    sounds.forEach((cue, i) => mixer.play(cue, 1, 3 + i * 0.68));
    // Leave a full loop boundary in the render.
    mixer.music(false, 20);
  });
  const crash = await mono(3, (mixer) => {
    mixer.strike({ cue: "glass", power: 1, side: 1 }, 1, 0.1);
    mixer.strike({ cue: "rail", power: 1, side: -1 }, 1, 0.1);
    for (let i = 0; i < 60; i++)
      mixer.strike({ cue: (["clack", "ping", "thud"] as const)[i % 3], power: 1, side: 0 }, 1, 0.1 + i * 0.012);
    for (const cue of ["jackpot", "land", "clatter", "coal"] as const) mixer.play(cue, 1, 0.1);
  });
  const solo = await mono(9, aiming(liveGain));
  const loud = await mono(9, aiming(1));
  const room = await mono(9, aiming(quietGain));
  const soft = voiceRange(-46, -72);
  const strong = voiceRange(-22, -60);
  const worst = (runs: { starts: number }[]) => Math.max(...runs.map((run) => run.starts));
  const delays = [0, 60, 150];
  const alone = { speakers: 1, guard: SPEAKER_DB };
  const crowd = { speakers: 3, guard: CROWD_DB };
  return {
    music: measure(mix.subarray(0, rate)),
    mix: measure(mix),
    crash: measure(crash),
    tails: measure(mix.subarray(23 * rate)),
    unguarded: listen(loud, { speakers: 3, range: defaults }).starts,
    unguardedSoft: listen(solo, { speakers: 1, range: soft }).starts,
    solo: worst([defaults, soft, strong].flatMap((range) => delays.map((delay) => listen(solo, { ...alone, range, delay })))),
    room: worst([defaults, soft, strong].flatMap((range) => delays.map((delay) => listen(room, { ...crowd, range, delay })))),
    // The guard must not swallow the player. Seven or more words in nine seconds of noise.
    heard: [defaults, soft, strong].map((range) => listen(solo, { ...alone, range, delay: 60, voice: range.talk }).starts),
    heardRoom: [defaults, soft, strong].map((range) => listen(room, { ...crowd, range, delay: 60, voice: range.talk }).starts),
    levels: { solo: db(measure(solo).rms), room: db(measure(room).rms) },
  };
}
