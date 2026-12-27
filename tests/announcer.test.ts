import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { beatAt, clips, COUNTDOWN_MS, raceCall, spokenAt, type ClipName } from "../src/sound/announcer";
import { listen } from "../src/voice/words";

test("calls that play into open mics hold no command, not even as separate phrases", () => {
  for (const clip of ["fifteen", "over"] as const) {
    for (const final of [true, false]) expect(listen(clips[clip].text, final).commands).toEqual([]);
    for (const word of clips[clip].text.split(/\s+/)) expect(listen(word).commands).toEqual([]);
  }
  // Why the recording does not say what the screen shows, and why the introduction needs closed mics.
  expect(listen("left!").commands).toEqual(["left"]);
  expect(spokenAt.flatMap(([word]) => listen(word).commands)).toHaveLength(5);
});

test("the race calls land on the start, the last 15 seconds and the end", () => {
  const shown = (t: number) => {
    const call = raceCall(t);
    return call && beatAt(call)?.show;
  };
  expect(raceCall(-COUNTDOWN_MS - 1)).toBeNull();
  expect(raceCall(-COUNTDOWN_MS)).toEqual({ clip: "intro", at: 0 });
  expect([-2700, -2000, -1300, -600, -1].map(shown)).toEqual(["3", "2", "1", "Go!", "Go!"]);
  expect(raceCall(0)).toBeNull();
  expect(raceCall(14_999)).toBeNull();
  expect(shown(15_000)).toBe("15 seconds left!");
  expect([27_000, 28_000, 29_000, 29_999, 30_000].map(shown)).toEqual(["3", "2", "1", "1", "Over!"]);
  expect(raceCall(31_000)).toBeNull();
  expect(raceCall(45_000, 60_000)).toEqual({ clip: "fifteen", at: 0 });
});

test("every recording exists, stays small and fits its beats", () => {
  for (const name of Object.keys(clips) as ClipName[]) {
    const { beats, length } = clips[name];
    const file = fileURLToPath(new URL("../src/sound/clips/" + name + ".mp3", import.meta.url));
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).size).toBeLessThan(100_000);
    const times = beats.map((beat) => beat.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times.at(-1)).toBeLessThan(length);
  }
});
