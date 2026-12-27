import { Sample } from "./synth";

// All motion loops have integral cycles, or return to silence between pulses.
// Their pitch and level follow the scene, independently of phase duration.
export const loops = ["motor", "creak", "charge", "windup", "risk"] as const;
export type Loop = (typeof loops)[number];
export type Cue =
  | "push"
  | "plunge"
  | "grab"
  | "lift"
  | "carry"
  | "drop"
  | "clatter"
  | "unwrap"
  | "gold"
  | "jackpot"
  | "slip"
  | "miss"
  | "coal"
  | "snatched"
  | "shove"
  | "tick"
  | "winner";
export type Sound = Loop | Cue;

const sin = (turns: number) => Math.sin(Math.PI * 2 * turns);

function knock(s: Sample, at: number, f: number, v: number) {
  s.tone(at, 0.12, f, v, f * 0.77, 0.002);
  s.tone(at, 0.07, f * 2.36, v * 0.5, f * 2.1, 0.002);
  s.brush(at, 0.072, v, 0.002);
}

export function effect(name: Sound) {
  const s = new Sample(name === "winner" ? 2.4 : name === "jackpot" || name === "gold" ? 1.6 : 1);
  switch (name) {
    case "motor":
      s.add(
        0,
        1,
        (t) =>
          (0.041 * sin(157 * t) + 0.016 * sin(314 * t) + 0.006 * sin(631 * t)) *
          (0.85 + 0.15 * sin(23 * t)),
      );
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
      s.tone(0, 0.14, 550, 0.065, 870);
      s.tone(0.064, 0.47, 920, 0.12, 148, 0.072);
      s.brush(0.05, 0.45, 0.13, 0.12);
      break;
    case "grab":
      // Left mitten, right mitten, then the bobble.
      knock(s, 0, 378, 0.135);
      knock(s, 0.026, 485, 0.12);
      knock(s, 0.068, 252, 0.16);
      s.bell(0.075, 81, 0.058, 0.32);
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
      s.tone(0, 0.33, 625, 0.105, 168, 0.044);
      s.brush(0.02, 0.28, 0.1);
      break;
    case "clatter":
      knock(s, 0, 225, 0.17);
      knock(s, 0.085, 395, 0.106);
      knock(s, 0.19, 292, 0.088);
      knock(s, 0.255, 395, 0.052);
      s.bell(0.035, 76, 0.048, 0.46);
      break;
    case "unwrap":
    case "gold":
    case "jackpot": {
      const count = name === "unwrap" ? 3 : name === "gold" ? 5 : 8;
      s.brush(0, 0.18, 0.17);
      [69, 73, 78, 81, 85, 81, 85, 86].slice(0, count).forEach((note, i) => {
        s.bell(0.082 * i, note, 0.096, 0.78);
        if (i === count - 1) s.bell(0.082 * i, note - 12, 0.07, 0.82);
      });
      break;
    }
    case "slip":
      s.tone(0, 0.21, 690, 0.089, 1080);
      s.tone(0.075, 0.48, 820, 0.12, 125, 0.032);
      knock(s, 0.34, 214, 0.093);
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
