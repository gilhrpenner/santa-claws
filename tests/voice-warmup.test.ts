import { expect, test } from "vitest";
import { Loudness } from "../src/voice/loudness";
import { voiceRange, WarmUp } from "../src/voice/warmUp";
import { tutorialWords } from "../src/voice/words";

const ROOM = -68;
/** A yelled word as 20 ms readings: it swells, holds and fades. */
const word = (loud: number) => [-20, -9, -3, 0, 0, -1, 0, -2, 0, -1, -4, -11, -22].map((db) => loud + db);

function warmUp(loud: number[], gain = 0, room = ROOM) {
  const warm = new WarmUp();
  const rest = () => { for (let i = 0; i < 15; i++) warm.read(room + gain + (i % 3)); };
  loud.forEach((db, i) => {
    rest();
    word(db + gain).forEach((reading) => warm.read(reading, i + 1));
    warm.word(i + 1, tutorialWords[i % tutorialWords.length]);
  });
  rest();
  return warm;
}

/** The strongest level a word reaches in play. */
function peak(warm: WarmUp, db: number, room = ROOM) {
  const voice = new Loudness(warm.result);
  for (let i = 0; i < 10; i++) voice.step(room);
  return Math.max(...word(db).map((reading) => voice.step(reading).meter.level));
}

test("the same yell reaches the middle level at any microphone gain", () => {
  for (const gain of [-16, -8, 0, 10]) {
    const warm = warmUp([-31, -29, -30, -28, -30], gain);
    expect(warm.done).toBe(true);
    const levels = [-40, -35, -30, -25, -20].map((db) => peak(warm, db + gain, ROOM + gain));
    expect(levels).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
  }
});

test("soft and strong rounds give the same steps", () => {
  const soft = warmUp([-44, -43, -45, -44]);
  const strong = warmUp([-21, -20, -22, -21]);
  expect(peak(soft, -44)).toBe(peak(strong, -21));
  expect(peak(soft, -28)).toBe(1);
  expect(peak(strong, -28)).toBeLessThan(peak(soft, -28));
});

test("one odd word, a cough or a bang does not move the result", () => {
  const usual = warmUp([-30, -30, -30, -30]).result!;
  expect(warmUp([-30, -30, -6, -30]).result!.talk).toBeCloseTo(usual.talk, 0);
  expect(warmUp([-30, -58, -30, -30]).result!.talk).toBeCloseTo(usual.talk, 0);
  const bang = warmUp([-30, -30, -30, -30]);
  for (let i = 0; i < 5; i++) bang.read(-3);
  expect(bang.result!.talk).toBe(usual.talk);
  expect(Math.abs(bang.result!.room - usual.room)).toBeLessThan(2);
});

test("repeating a word replaces its level, one yell counts as one sample even with grab", () => {
  const warm = warmUp([-30, -30]);
  expect(warm.done).toBe(false);
  warm.word(2, "grab");
  expect(warm.done).toBe(false);
  word(-20).forEach((reading) => warm.read(reading, 9));
  warm.word(9, "left");
  expect(warm.result!.talk).toBeCloseTo(-25, 0);
});

test("too few words give no result", () => {
  expect(new WarmUp().result).toBeUndefined();
  expect(warmUp([-30]).result).toBeUndefined();
  const blip = warmUp([-30]);
  blip.read(-20, 2);
  blip.word(2, "back");
  expect(blip.result).toBeUndefined();
});

test.each([
  [-80, -90], [-54, -60], [-30, -20], [-10, -65], [0, -30], [-40, -41],
])("voice %i dB in a room of %i dB keeps every level within reach", (voice, room) => {
  const range = voiceRange(voice, room);
  expect(range.room + 6).toBeLessThanOrEqual(range.whisper);
  expect(range.whisper).toBeLessThan(range.talk);
  expect(range.talk + 8).toBeLessThanOrEqual(range.scream);
  expect(range.scream).toBeLessThanOrEqual(-4);
  const levels = [range.whisper, range.talk, range.scream].map(() => new Loudness(range));
  expect([range.whisper, range.talk, range.scream].map((db, i) => {
    levels[i].step(-100);
    return levels[i].step(db).meter.level;
  })).toEqual([0.2, 0.6, 1]);
});

test("the round itself hears soft voices and settles to the room it is in", () => {
  const soft = new WarmUp();
  for (let i = 0; i < 40; i++) soft.read(-78 + (i % 3));
  const voice = new Loudness(soft.listening);
  voice.step(-78);
  expect(voice.step(-60).change?.kind).toBe("start");
  const noisy = new WarmUp();
  for (let i = 0; i < 40; i++) noisy.read(-50 + (i % 4));
  const calm = new Loudness(noisy.listening);
  for (let i = 0; i < 40; i++) expect(calm.step(-50 + (i % 4)).change).toBeUndefined();
});

test("the loudest moment of a short word reaches the game", () => {
  const warm = warmUp([-30, -31, -29, -30]);
  const sent = (db: number) => {
    const voice = new Loudness(warm.result);
    voice.step(ROOM);
    return Math.max(...word(db).map((reading) => {
      const { change } = voice.step(reading);
      return change && change.kind !== "end" ? change.level : 0;
    }));
  };
  expect([-40, -35, -30, -25, -20].map(sent)).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
});

test("a short peak reaches the trolley even between updates and before recognition", async () => {
  const { initialState, runToTick } = await import("../shared/sim");
  const warm = warmUp([-30, -31, -29, -30]);
  const travel = (db: number, early: boolean) => {
    const voice = new Loudness(warm.result);
    const log: import("../shared/contract").Input[] = [];
    const base = { player: 0, control: "voice", yell: 1 } as const;
    voice.step(ROOM);
    // Brief vowel with a quiet onset and consonant tail.
    const readings = [-48, db, db, -48, -49, -50, -60, ROOM, ROOM, ROOM, ROOM, ROOM];
    readings.forEach((reading, i) => {
      const { change } = voice.step(reading);
      if (!change) return;
      const event = { ...base, seq: log.length, tick: Math.floor(i * 1.2) };
      if (change.kind === "end") log.push({ ...event, kind: "end" });
      else log.push({ ...event, kind: "hold", level: change.level });
    });
    const tick = early ? 2 : 25;
    log.push({ ...base, tick, seq: log.length, kind: "word", word: "right" });
    log.sort((a, b) => a.tick - b.tick);
    const start = initialState({ seed: 1, mode: "practice" });
    return runToTick(start, tick + 90, log).trolleyX;
  };
  for (const early of [false, true]) {
    const [soft, normal, loud] = [-40, -30, -20].map(db => travel(db, early));
    expect(soft).toBeGreaterThan(0);
    expect(normal).toBeGreaterThan(soft * 3);
    expect(loud).toBeGreaterThan(normal * 2);
  }
});

test("a continuous run of back calls can climb through all five levels", async () => {
  const { Matcher } = await import("../src/voice/matcher");
  const voice = new Loudness(voiceRange(-23, -65));
  const matcher = new Matcher();
  matcher.dispatch(0, { kind: "turn", turnId: "a", followUpGrab: true });
  const calls: number[] = [];
  let at = 0;
  let peak = 0;
  for (const db of [-32, -27, -23, -18, -13]) {
    for (let i = 0; i < 6; i++) {
      const { change } = voice.step(db);
      at += 20;
      for (const event of matcher.dispatch(at, change ?? { kind: "tick" })) {
        if (event.kind === "hold") peak = event.level;
      }
    }
    const effects = matcher.dispatch(at, {
      kind: "message", socket: 0, turn_order: 0, end_of_turn: false,
      transcript: "back".repeat(calls.length + 1),
    });
    for (const e of effects) if (e.kind === "word" && e.word === "forward") calls.push(peak);
  }
  expect(calls).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
});

test("five words in a single quiet phrase still set the playing range", () => {
  const warm = warmUp([-43]);
  for (const command of tutorialWords) warm.word(1, command);
  expect(warm.done).toBe(true);
  expect(warm.result?.talk).toBeCloseTo(-43, 0);
});
