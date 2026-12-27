// Executed in the browser by sound.spec.ts. Only aggregate numbers leave
// the page. The graph and detector are the same ones used during a game.
import { Mixer, quietGain } from "../src/sound/mixer";
import type { Cue } from "../src/sound/effects";
import { Loudness } from "../src/voice/loudness";
import { createFramer } from "../src/voice/loudness/frames";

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
function yells(data: Float32Array, gain: number) {
  const detector = new Loudness();
  let starts = 0;
  let max = -Infinity;
  const read = createFramer(rate, (db) => {
    if (typeof db !== "number") return;
    max = Math.max(db, max);
    if (detector.step(db).change?.kind === "start") starts++;
  });
  // -65 dBFS room floor plus three nearby speakers, conservatively summed
  // in phase. Model -24 dB from each speaker output to the microphone.
  const spill = 3 * 10 ** (-24 / 20) * gain;
  read(data.map((x, i) => x * spill + 0.000795 * Math.sin((2 * Math.PI * 100 * i) / rate)));
  return { starts, max };
}

export async function render() {
  const context = new OfflineAudioContext(1, 24 * rate, rate);
  const mixer = new Mixer(context);
  mixer.music(true);
  mixer.move({ motor: 0.6, creak: 0.6, charge: 0.85, windup: 0.4 }, 1);
  mixer.move({ motor: 1, risk: 1 }, 2);
  mixer.move({}, 3);
  const sounds: Cue[] = [
    "tick",
    "push",
    "shove",
    "plunge",
    "grab",
    "lift",
    "carry",
    "drop",
    "clatter",
    "unwrap",
    "gold",
    "jackpot",
    "miss",
    "slip",
    "snatched",
    "coal",
    "winner",
  ];
  sounds.forEach((cue, i) => mixer.play(cue, 1, 3 + i * 0.68));
  // Leave a full loop boundary in the render.
  mixer.music(false, 20);
  const mix = (await context.startRendering()).getChannelData(0);
  mixer.dispose();

  const room = new OfflineAudioContext(1, 14 * rate, rate);
  const quiet = new Mixer(room);
  sounds.forEach((cue, i) => quiet.play(cue, quietGain, 0.2 + i * 0.68));
  const effects = (await room.startRendering()).getChannelData(0);
  quiet.dispose();
  return {
    music: measure(mix.subarray(0, rate)),
    mix: measure(mix),
    tails: measure(mix.subarray(21 * rate)),
    guarded: yells(effects, 1),
    unguarded: yells(effects, 1 / quietGain),
  };
}
