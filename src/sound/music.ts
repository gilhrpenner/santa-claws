import { hz, Sample } from "./synth";

// A little 6/8 music-box dance. Each row is bass, two answering plucks,
// then six eighth-note slots for the bells. Leave space for the machine.
const bars = [
  [50, 54, 61, 0, 73, 76, 78, 0, 73],
  [47, 54, 62, 74, 0, 0, 0, 69, 71],
  [43, 55, 59, 73, 71, 0, 69, 0, 66],
  [45, 55, 61, 64, 0, 69, 0, 0, 0],

  [50, 54, 61, 0, 73, 76, 78, 0, 81],
  [47, 54, 62, 76, 0, 74, 0, 0, 71],
  [52, 55, 62, 67, 0, 71, 0, 74, 76],
  [45, 55, 61, 73, 0, 0, 0, 0, 69],

  [43, 55, 59, 71, 0, 0, 74, 0, 78],
  [42, 54, 57, 0, 76, 73, 69, 0, 0],
  [40, 55, 59, 67, 0, 71, 74, 0, 76],
  [45, 55, 61, 0, 73, 0, 0, 69, 76],

  [50, 54, 61, 78, 0, 0, 0, 76, 73],
  [47, 54, 62, 74, 0, 69, 0, 71, 0],
  [45, 55, 61, 0, 64, 67, 73, 0, 76],
  [50, 54, 59, 74, 0, 0, 0, 0, 0],
];

export function music() {
  const eighth = 0.2;
  const song = new Sample(bars.length * 6 * eighth);
  bars.forEach(([root, low, high, ...melody], bar) => {
    const at = bar * 6 * eighth;
    const bass = hz(root);
    song.tone(at, 0.57, bass * 1.02, 0.046, bass, 0.012);
    song.tone(at, 0.38, bass * 2, 0.018);
    for (const beat of [2, 4]) {
      const t = at + beat * eighth;
      song.tone(t, 0.31, hz(low), 0.015);
      song.tone(t + 0.015, 0.29, hz(high), 0.014);
      song.brush(t, 0.085, 0.015);
    }
    melody.forEach((note, i) => {
      if (!note) return;
      const t = at + i * eighth;
      song.bell(
        t,
        note,
        i % 3 ? 0.028 : 0.036,
        bar === bars.length - 1 ? 1.75 : i % 3 ? 0.65 : 0.95,
      );
      if (bar >= 8) song.bell(t + 0.31, note - 12, 0.006);
    });
  });
  return song;
}
