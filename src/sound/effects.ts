import { Sample } from "./synth";

// All motion loops have integral cycles, or return to silence between pulses.
// Their pitch and level follow the scene, independently of phase duration.
export const loops = ["motor", "swing", "creak", "charge", "windup", "risk"] as const;
export type Loop = (typeof loops)[number];
export const cues = [
  "push",
  "plunge",
  "land",
  "grab",
  "lift",
  "carry",
  "drop",
  "clatter",
  "doorstep",
  "unwrap",
  "gold",
  "jackpot",
  "slip",
  "miss",
  "coal",
  "snatched",
  "shove",
  "tick",
  "count",
  "go",
  "winner",
  "clack",
  "thud",
  "ping",
  "glass",
  "rail",
] as const;
export type Cue = (typeof cues)[number];
export type Sound = Loop | Cue;

const sin = (turns: number) => Math.sin(Math.PI * 2 * turns);

function knock(s: Sample, at: number, f: number, v: number) {
  s.tone(at, 0.12, f, v, f * 0.77, 0.002);
  s.tone(at, 0.07, f * 2.36, v * 0.5, f * 2.1, 0.002);
  s.brush(at, 0.072, v, 0.002);
}

// The hollow plastic of a capsule, a pane in its frame and the steel of the gantry.
const shell = [[980, 0.4, 0.016], [2150, 1, 0.011], [3480, 0.6, 0.008], [5230, 0.35, 0.005]] as const;
const pane = [[186, 0.9, 0.09], [412, 0.6, 0.12], [655, 0.35, 0.1], [1290, 0.3, 0.16], [2140, 0.18, 0.12]] as const;
const steel = [[540, 1, 0.06], [865, 0.7, 0.09], [1422, 0.5, 0.1], [2390, 0.32, 0.07], [3620, 0.18, 0.05]] as const;

function capsule(s: Sample, at: number, v: number, pitch = 1) {
  s.strike(at, v, shell, pitch);
  s.brush(at, 0.014, v * 0.9, 0.0008);
}

/** A few capsules knocking about, closer together and quieter as they settle. */
function scatter(s: Sample, at: number, count: number, v: number, wide: number) {
  for (let i = 0; i < count; i++) {
    const late = 1 - (1 - i / count) ** 1.7;
    capsule(s, at + wide * late, v * (1 - 0.7 * late), 0.86 + ((i * 5) % 7) * 0.055);
  }
}

const seconds: Partial<Record<Sound, number>> = {
  winner: 2.4, jackpot: 2.2, gold: 1.7, unwrap: 1.2, swing: 2,
  clack: 0.13, thud: 0.3, ping: 0.4, count: 0.4, go: 0.55, doorstep: 0.6,
};

export function effect(name: Sound) {
  const s = new Sample(seconds[name] ?? 1);
  switch (name) {
    case "motor":
      s.add(0, 1, (t) => {
        // A small electric motor turning a chain.
        const hum = 0.036 * sin(157 * t) + 0.02 * sin(314 * t) + 0.011 * sin(471 * t) + 0.007 * sin(942 * t);
        const link = Math.max(0, sin(23 * t)) ** 8;
        return hum * (0.8 + 0.2 * sin(23 * t)) + 0.012 * link * sin(1770 * t);
      });
      break;
    case "swing":
      s.air(170, 980, 0.085);
      break;
    case "creak":
      for (let i = 0; i < 6; i++) {
        const f = 460 + 110 * sin(i / 5);
        s.tone(i * 0.043, 0.085, f, 0.032, f - 55);
        s.brush(i * 0.043, 0.05, 0.03);
      }
      break;
    case "charge":
      s.add(
        0,
        1,
        (t) => (0.037 * sin(294 * t) + 0.013 * sin(441 * t)) * (0.83 + 0.17 * sin(7 * t)),
      );
      break;
    case "windup":
      for (let i = 0; i < 8; i++) knock(s, i / 8, i % 2 ? 440 : 350, 0.055);
      break;
    case "risk":
      for (const t of [0, 0.18, 0.5, 0.68]) {
        s.tone(t, 0.27, 215, 0.074, 110);
        s.tone(t, 0.13, 441, 0.026, 310);
      }
      break;
    case "push":
      s.brush(0, 0.32, 0.24, 0.085);
      s.tone(0, 0.31, 265, 0.09, 670, 0.045);
      break;
    case "plunge":
      s.tone(0, 0.14, 550, 0.055, 870);
      s.tone(0.064, 0.47, 920, 0.1, 148, 0.072);
      s.brush(0.05, 0.5, 0.17, 0.14);
      // The ratchet pays out the cable.
      for (let i = 0; i < 9; i++) s.strike(0.05 + 0.4 * (i / 9) ** 0.8, 0.045, steel, 1.5 - i * 0.05);
      break;
    case "land":
      s.tone(0, 0.2, 132, 0.27, 58, 0.003);
      s.brush(0, 0.14, 0.2, 0.004);
      scatter(s, 0.006, 8, 0.12, 0.34);
      break;
    case "grab":
      // Left mitten, right mitten, then the bobble.
      knock(s, 0, 378, 0.135);
      knock(s, 0.026, 485, 0.12);
      knock(s, 0.068, 252, 0.16);
      s.bell(0.075, 81, 0.058, 0.32);
      capsule(s, 0.028, 0.13, 0.9);
      capsule(s, 0.07, 0.1, 1.06);
      break;
    case "lift":
      s.tone(0, 0.57, 196, 0.095, 590, 0.066);
      s.tone(0.035, 0.49, 392, 0.038, 1180, 0.08);
      for (let i = 0; i < 5; i++) knock(s, 0.07 * i, 330 + 48 * i, 0.04);
      break;
    case "carry":
      [81, 78, 85, 81].forEach((n, i) => {
        s.bell(i * 0.151, n, i % 2 ? 0.039 : 0.062, 0.53);
        s.brush(i * 0.151, 0.09, 0.042);
      });
      break;
    case "drop":
      s.tone(0, 0.36, 625, 0.095, 150, 0.03);
      s.brush(0.02, 0.32, 0.12, 0.05);
      capsule(s, 0.24, 0.08, 1.1);
      break;
    case "clatter":
      // Down the chute: a hollow box with a capsule rattling through it.
      [0, 0.085, 0.16, 0.222, 0.272, 0.312].forEach((at, i) => {
        capsule(s, at, 0.17 * 0.8 ** i, 0.92 + (i % 3) * 0.08);
        s.tone(at, 0.11, 196 + 22 * (i % 2), 0.13 * 0.78 ** i, 142, 0.002);
      });
      s.bell(0.035, 76, 0.045, 0.46);
      break;
    case "doorstep":
      s.tone(0, 0.18, 118, 0.2, 60, 0.004);
      s.brush(0, 0.38, 0.22, 0.012);
      break;
    case "unwrap":
    case "gold":
    case "jackpot": {
      const count = name === "unwrap" ? 3 : name === "gold" ? 5 : 8;
      // The latch pops and both halves ring.
      s.tone(0, 0.07, 340, 0.15, 1150, 0.002);
      capsule(s, 0.012, 0.15, 0.82);
      capsule(s, 0.052, 0.1, 1.12);
      s.brush(0, 0.2, 0.15);
      const last = 0.05 + 0.082 * (count - 1);
      [69, 73, 78, 81, 85, 81, 85, 86].slice(0, count).forEach((note, i) => {
        s.bell(0.05 + 0.082 * i, note, 0.09, 0.78);
        if (i === count - 1) s.bell(0.05 + 0.082 * i, note - 12, 0.07, 0.82);
      });
      if (name !== "unwrap") for (const note of [66, 69, 74]) s.bell(last, note, 0.04, 1);
      // Gold dust, and for the jackpot a tray full of it.
      const dust = name === "jackpot" ? 22 : name === "gold" ? 9 : 4;
      for (let i = 0; i < dust; i++)
        s.bell(last + 0.06 + i * 0.045, 93 + ((i * 7) % 12), 0.021 * (1 - i / dust / 1.4), 0.3);
      if (name === "jackpot")
        for (let i = 0; i < 14; i++) s.strike(last + 0.1 + i * 0.058, 0.03 * (1 - i / 20), steel, 2.1 + ((i * 3) % 5) * 0.14);
      break;
    }
    case "slip":
      s.tone(0, 0.21, 690, 0.089, 1080);
      s.tone(0.075, 0.48, 820, 0.12, 125, 0.032);
      s.brush(0.02, 0.12, 0.13, 0.03);
      break;
    case "miss":
      s.tone(0, 0.31, 440, 0.11, 418);
      s.tone(0.18, 0.54, 330, 0.12, 215);
      break;
    case "coal":
      knock(s, 0, 174, 0.19);
      knock(s, 0.12, 196, 0.083);
      s.tone(0.16, 0.68, 217, 0.1, 86);
      s.tone(0.16, 0.6, 331, 0.057, 132);
      break;
    case "snatched":
      [83, 80, 76, 71].forEach((n, i) => s.bell(i * 0.064, n, 0.08, 0.29));
      s.tone(0.26, 0.33, 266, 0.09, 780);
      break;
    case "shove":
      s.brush(0, 0.26, 0.23);
      s.tone(0, 0.34, 164, 0.148, 617);
      s.tone(0.106, 0.36, 390, 0.075, 166);
      break;
    case "tick":
      knock(s, 0, 815, 0.072);
      break;
    case "count":
      // Under the announcer: a small bell and a wooden tap.
      knock(s, 0, 620, 0.06);
      s.bell(0, 81, 0.05, 0.36);
      break;
    case "go":
      knock(s, 0, 780, 0.07);
      [81, 85, 88].forEach((note, i) => s.bell(i * 0.045, note, 0.05, 0.4));
      break;
    case "clack":
      capsule(s, 0, 0.3);
      break;
    case "thud":
      s.tone(0, 0.16, 158, 0.27, 74, 0.002);
      s.brush(0, 0.06, 0.15, 0.002);
      capsule(s, 0, 0.14, 0.78);
      s.tone(0.006, 0.09, 390, 0.08, 230, 0.001);
      break;
    case "ping":
      s.strike(0, 0.12, [[1420, 1, 0.045], [2310, 0.6, 0.035], [3890, 0.35, 0.022], [5600, 0.2, 0.013]]);
      capsule(s, 0, 0.12, 0.95);
      break;
    case "glass":
      // Santa's padding, then the whole pane shaking in its frame.
      s.tone(0, 0.22, 128, 0.32, 56, 0.003);
      s.brush(0, 0.17, 0.3, 0.004);
      [0.006, 0.071, 0.122, 0.163, 0.196].forEach((at, i) => s.strike(at, 0.17 * 0.55 ** i, pane, 1 + i * 0.03));
      for (let i = 0; i < 7; i++) s.bell(0.08 + i * 0.055, 95 + ((i * 5) % 9), 0.013 * (1 - i / 9), 0.2);
      break;
    case "rail":
      s.tone(0, 0.17, 104, 0.26, 52, 0.002);
      s.strike(0, 0.19, steel);
      s.strike(0.052, 0.09, steel, 1.12);
      for (let i = 0; i < 6; i++) s.strike(0.11 + i * 0.05, 0.036 * (1 - i / 7), steel, 1.7 + (i % 3) * 0.2);
      break;
    case "winner":
      [66, 69, 76, 74, 78, 81, 78, 86].forEach((note, i) => {
        const at = [0, 0.13, 0.26, 0.52, 0.64, 0.77, 1.03, 1.16][i];
        s.bell(at, note, 0.093, 0.91);
        s.tone(at, 0.49, 147 * (i < 4 ? 1 : 2), 0.064);
      });
      [62, 69, 78].forEach((note) => s.bell(1.16, note, 0.052, 1.2));
      break;
  }
  return s;
}
