import { expect, test } from "vitest";
import { Matcher, type Signal } from "../src/voice/matcher";
import type { HeardWord, Word } from "../shared/contract";

function play(followUpGrab = true, every = false) {
  const matcher = new Matcher(700);
  const shown: { id: number; yell: number; words: string; level: number }[] = [];
  const text = ({ text, word }: HeardWord) => (word ? text.toUpperCase() : text);
  const send = (at: number, signal: Signal) => matcher.dispatch(at, signal).filter((effect) => {
    if (effect.kind !== "heard") return true;
    const { id, yell, words, level } = effect;
    shown.push({ id, yell, words: words.map(text).join(" "), level });
    return false;
  });
  const message = (at: number, order: number, transcript: string, final = false, socket = 1) =>
    send(at, { kind: "message", socket, turn_order: order, end_of_turn: final, transcript });
  send(0, { kind: "socket", socket: 1 });
  send(0, { kind: "turn", turnId: "a", followUpGrab, every });
  return {
    matcher, send, message, shown,
    start: (at: number) => send(at, { kind: "start", level: 0.6 }),
    end: (at: number) => send(at, { kind: "end" }),
    tick: (at: number) => send(at, { kind: "tick" }),
  };
}

const force = { kind: "ForceEndpoint" };
const mute = { kind: "silence", on: true };
const word = (yell: number, word: Word) => ({ kind: "word", yell, word });
const isWord = (effect: { kind: string }) => effect.kind === "word";

test("reacts immediately, ignores revised partials and counts distinct repetitions, ends early", () => {
  const { start, send, message, end, matcher } = play();
  expect(start(0)).toEqual([{ kind: "hold", yell: 1, level: 0.6 }, { kind: "silence", on: false }]);
  expect(message(90, 0, "hmm")).toEqual([]);
  expect(message(160, 0, "LEEEEFT")).toEqual([word(1, "left")]);
  expect(message(230, 0, "right")).toEqual([]);
  expect(send(280, { kind: "level", level: 1 })).toEqual([{ kind: "hold", yell: 1, level: 1 }]);
  expect(end(350)).toEqual([{ kind: "end", yell: 1 }, force, mute]);
  expect(message(380, 0, "left, left!", true)).toEqual([{ ...word(1, "left"), pulse: 1 }]);
  expect(matcher.queue).toEqual([]);
});

test("routes empty finals and two quick yells in FIFO order", () => {
  const { start, message, end } = play();
  start(0); end(180); start(260);
  expect(message(310, 0, "", true)).toEqual([]);
  expect(message(320, 1, "right")).toEqual([word(2, "right")]);
  end(470);
  expect(message(480, 1, "", true)).toEqual([]);
});

test("never reassigns a late partial or final after a fizzle", () => {
  const { start, end, tick, message, matcher } = play();
  start(0); end(200);
  tick(1400);
  expect(matcher.queue).toEqual(["discard"]);
  start(1420); end(1600);
  expect(message(1610, 0, "grab")).toEqual([]);
  expect(message(1750, 0, "grab", true)).toEqual([]);
  expect(message(1790, 1, "left", true)).toEqual([word(2, "left")]);
});

test("quiet speech before a yell cannot seed its first partial", () => {
  const { start, message } = play();
  expect(message(10, 0, "right")).toContainEqual(force);
  expect(start(20)).toEqual([]);
  expect(message(30, 0, "right", true)).toEqual([]);
  start(100);
  expect(message(150, 1, "left")).toEqual([word(1, "left")]);
});

test("drains unsolicited finals and their empty replies", () => {
  const { start, message, matcher } = play();
  expect(message(20, 0, "grab", true)).toContainEqual({ kind: "resync" });
  expect(matcher.queue).toEqual(["discard"]);
  expect(start(30)).toEqual([]);
  expect(message(40, 1, "", true)).toEqual([]);
  start(100);
  expect(message(210, 2, "left")).toEqual([word(1, "left")]);
});

test.each([120, 700])("unexpected final at %i ms forces a discard boundary before listening again", at => {
  const { start, message, matcher } = play();
  start(0);
  const effects = message(at, 0, "grab", true);
  expect(effects.filter(isWord)).toEqual([]);
  expect(effects).toContainEqual(force);
  expect(effects).toContainEqual(mute);
  expect(matcher.queue).toEqual(["discard"]);
  message(at + 20, 1, "", true);
  expect(matcher.queue).toEqual([]);
});

test("an incomplete ordinary word cannot trigger a grab", () => {
  const { start, end, message } = play();
  start(0);
  expect(message(100, 0, "gra")).toEqual([]);
  end(300);
  expect(message(360, 0, "grand", true)).toEqual([]);
});

test("skipped turn_order discards every pending command until drained", () => {
  const { start, end, message, matcher } = play();
  start(0); end(130); start(150); end(300);
  expect(message(340, 2, "left")).toContainEqual({ kind: "resync" });
  expect(matcher.queue).toEqual(["discard", "discard"]);
  expect(message(360, 2, "grab", true)).toEqual([]);
  expect(start(370)).toEqual([]);
  expect(message(420, 3, "right", true)).toEqual([]);
  start(500); end(650);
  expect(message(670, 4, "left", true)).toEqual([word(3, "left")]);
});

test("a lost final enters resync and eventually requires a fresh socket", () => {
  const { start, end, tick } = play();
  start(0); end(200);
  expect(tick(3201)).toContainEqual({ kind: "resync" });
  expect(start(3300)).toEqual([]);
  expect(tick(4300)).toContainEqual({ kind: "reconnect" });
});

test("turn change mid-yell cuts real audio, discards old words and isolates old sockets", () => {
  const { start, send, message, matcher } = play();
  start(0);
  const effects = send(260, { kind: "turn", turnId: "b", followUpGrab: true });
  expect(effects).toContainEqual(force);
  expect(effects).toContainEqual(mute);
  expect(matcher.queue).toEqual(["discard"]);
  start(310);
  expect(message(400, 0, "grab", true)).toEqual([]);
  send(410, { kind: "socket", socket: 2 });
  start(470);
  expect(message(500, 1, "right", true)).toEqual([]);
  expect(message(510, 0, "left", false, 2)).toEqual([word(3, "left")]);
});

test("a rejected word retries exactly once, only while the same yell is active", () => {
  const { start, send, message, end } = play();
  const rejected = { kind: "rejected", yell: 1, word: "left" } as const;
  start(0);
  expect(send(80, rejected)).toEqual([]);
  message(100, 0, "left");
  expect(send(120, rejected)).toEqual([word(1, "left")]);
  expect(send(160, rejected)).toEqual([]);
  end(250); start(280);
  expect(send(300, rejected)).toEqual([]);
});

test("LEFT then GRAB with a pause uses two yells even if the first final arrives late", () => {
  const { start, end, message } = play();
  start(0); end(350); start(470);
  expect(message(520, 0, "left", true)).toEqual([word(1, "left")]);
  end(720);
  expect(message(770, 1, "grab", true)).toEqual([word(2, "grab")]);
});

test("LEFT then GRAB without a pause, in one transcript or across endpoints", () => {
  const { start, end, message, tick, matcher } = play();
  start(0);
  expect(tick(699)).toEqual([]);
  expect(tick(700)).toEqual([force]);
  expect(matcher.queue).toEqual(["yell", "yell"]);
  expect(message(760, 0, "left", true)).toEqual([word(1, "left")]);
  expect(message(810, 1, "right")).toEqual([{ ...word(1, "right"), pulse: 1 }]);
  expect(message(890, 1, "grab")).toEqual([]);
  expect(end(980)).toEqual([{ kind: "end", yell: 1 }, force, mute]);
  expect(message(1020, 1, "grab", true)).toEqual([word(1, "grab")]);
  start(1100); end(1600);
  expect(message(1700, 2, "left grab", true)).toEqual([word(2, "left"), word(2, "grab")]);
});

test("a saboteur can keep steering but cannot grab", () => {
  const { start, send, end, tick, message } = play(false);
  start(0);
  expect(tick(700)).toEqual([force]);
  expect(message(720, 0, "left grab", true)).toEqual([word(1, "left")]);
  expect(send(800, { kind: "level", level: 1 })).toEqual([{ kind: "hold", yell: 1, level: 1 }]);
  expect(end(900)).toEqual([{ kind: "end", yell: 1 }, force, mute]);
});

test("quick depth yells stay independent and a prefixed partial cannot end the turn", () => {
  const { start, end, message } = play();
  start(0);
  expect(message(90, 0, "go fron")).toEqual([]);
  expect(message(120, 0, "go front")).toEqual([word(1, "back")]);
  end(180);
  start(250);
  expect(message(260, 0, "go front", true)).toEqual([]);
  expect(message(300, 1, "Santa, baaaack")).toEqual([word(2, "forward")]);
  end(370);
  expect(message(390, 1, "Santa, bak", true)).toEqual([]);
  start(430);
  expect(message(500, 2, "go grab")).toEqual([]);
  end(630);
  expect(message(690, 2, "go grab lunch", true)).toEqual([]);
  start(850);
  expect(message(920, 3, "grab")).toEqual([]);
  end(960);
  expect(message(980, 3, "grabbed", true)).toEqual([]);
  start(1030); end(1450);
  expect(message(1480, 4, "Santa, grab", true)).toEqual([word(5, "grab")]);
});

test("heard words follow their own yell and its loudest level", () => {
  const { start, send, message, end, shown } = play();
  start(0);
  message(100, 0, "hm");
  message(160, 0, "left");
  message(200, 0, "leeeft");
  send(300, { kind: "level", level: 1 });
  send(360, { kind: "level", level: 0.4 });
  end(400);
  message(420, 0, "left it", true);
  start(500); end(700);
  message(720, 1, "forward", true);
  expect(shown).toEqual([
    { id: 1, yell: 1, words: "LEFT", level: 0.6 },
    { id: 1, yell: 1, words: "LEFT", level: 1 },
    { id: 2, yell: 2, words: "forward", level: 0.6 },
  ]);
});

test("heard words keep their yell's colour after the endpoint, and stay empty for discarded speech", () => {
  const { start, send, message, end, shown, tick } = play();
  start(0);
  tick(700);
  message(760, 0, "left", true);
  send(900, { kind: "level", level: 0.8 });
  end(980);
  message(1020, 1, "grab", true);
  start(1100); end(1300);
  send(1310, { kind: "leave" });
  message(1400, 2, "secret", true);
  expect(shown.map(({ id, words, level }) => [id, words, level])).toEqual([
    [1, "LEFT", 0.6], [1, "LEFT", 0.8], [2, "GRAB", 0.8],
  ]);
});

test("only the pilot's grab counts as a word", () => {
  const { start, end, message, shown } = play(false);
  start(0); end(80);
  message(100, 0, "left grab", true);
  expect(shown[0].words).toBe("LEFT grab");
});

test("a turn that takes every word follows a run of them across endpoints", () => {
  const { start, tick, message, end, matcher } = play(false, true);
  start(0);
  expect(tick(700)).toEqual([force]);
  expect(matcher.queue).toEqual(["yell", "yell"]);
  expect(message(740, 0, "left right", true)).toEqual([word(1, "left"), word(1, "right")]);
  expect(tick(1300)).toEqual([]);
  expect(tick(1400)).toEqual([force]);
  expect(message(1420, 1, "front", true)).toEqual([word(1, "back")]);
  end(1700);
  expect(message(1750, 2, "back", true)).toEqual([word(1, "forward")]);
  expect(matcher.queue).toEqual([]);
});

test("four calls in one breath count exactly once each across partials and endpoints", () => {
  const { start, message, end, tick } = play();
  start(0);
  expect(message(120, 0, "left")).toEqual([word(1, "left")]);
  expect(message(310, 0, "left left")).toEqual([{ ...word(1, "left"), pulse: 1 }]);
  expect(message(410, 0, "left left")).toEqual([]);
  tick(700);
  expect(message(710, 0, "left left left", true)).toEqual([{ ...word(1, "left"), pulse: 2 }]);
  end(950);
  expect(message(1010, 1, "left grab", true)).toEqual([{ ...word(1, "left"), pulse: 3 }, word(1, "grab")]);
});

test("a joined repeat in a revised partial adds just one push and a final grab", () => {
  const { start, message, end } = play();
  start(0);
  expect(message(100, 0, "right")).toEqual([word(1, "right")]);
  expect(message(200, 0, "rightrightgra")).toEqual([{ ...word(1, "right"), pulse: 1 }]);
  expect(message(300, 0, "right right grab")).toEqual([]);
  end(400);
  expect(message(500, 0, "rightrightgrab", true)).toEqual([word(1, "grab")]);
});

test("a long series continues beyond 32 shoves and still accepts a grab", () => {
  const { start, end, message } = play();
  start(0); end(200);
  const output = message(300, 0, "left ".repeat(35) + "grab", true);
  expect(output).toHaveLength(36);
  expect(output[34]).toEqual({ ...word(1, "left"), pulse: 34 });
  expect(output.at(-1)).toEqual(word(1, "grab"));
});

test("grab can come first in the tutorial without ending practice", () => {
  const { start, end, message } = play(true, true);
  start(0); end(200);
  expect(message(300, 0, "grab left right front back", true)).toEqual([
    word(1, "grab"), word(1, "left"), word(1, "right"), word(1, "back"), word(1, "forward"),
  ]);
});

test("card choices require a complete final in their own turn and never emit steering words", () => {
  const { start, message, end, tick, shown, send } = play();
  start(0); end(160);
  send(200, { kind: "turn", turnId: "decision", deciding: true, followUpGrab: false });
  expect(message(270, 0, "keep it", true)).toEqual([]);
  start(300);
  expect(message(400, 1, "try for jackpot")).toEqual([]);
  expect(tick(1100)).toEqual([]);
  end(1400);
  expect(message(1500, 1, "try for jackpot or keep it", true)).toEqual([]);
  start(1600); end(2000);
  expect(message(2100, 2, "left grab", true)).toEqual([]);
  start(2200); end(3400);
  expect(message(3500, 3, "Try for jackpot!", true)).toEqual([{ kind: "decision", choice: "jackpot" }]);
  start(3600); end(4000);
  send(4100, { kind: "leave" });
  expect(message(4200, 4, "keep it", true)).toEqual([]);
  expect(shown).toHaveLength(0);
});

test("a fresh final can repeat grab while the same yell is still active", () => {
  const { start, tick, message, end } = play();
  start(0);
  tick(700);
  expect(message(780, 0, "grab grab", true)).toEqual([word(1, "grab")]);
  end(950);
  expect(message(990, 1, "grab", true)).toEqual([word(1, "grab")]);
  start(1200); end(1400);
  expect(message(1450, 2, "grab", true)).toEqual([word(2, "grab")]);
});

test("prolonged noise cannot become an isolated card choice", () => {
  const { start, tick, message, end, send } = play();
  send(0, { kind: "turn", turnId: "choice", deciding: true, followUpGrab: false });
  start(20);
  expect(tick(4100)).toEqual([force, mute]);
  expect(message(4200, 0, "try for jackpot", true)).toEqual([]);
  end(4900);
  start(5100); end(5900);
  expect(message(6000, 1, "Keep it.", true)).toEqual([{ kind: "decision", choice: "keep" }]);
});

test("a partial at the split gets time to finish without guessing grab", () => {
  const { start, message, end, tick } = play();
  start(0);
  expect(message(640, 0, "back gra")).toEqual([word(1, "forward")]);
  expect(tick(700)).toEqual([]);
  expect(message(810, 0, "back grab")).toEqual([]);
  expect(tick(820)).toEqual([force]);
  expect(message(890, 0, "back grab", true)).toEqual([word(1, "grab")]);
  end(900);
  message(990, 1, "", true);
  start(1000);
  message(1640, 2, "gra");
  expect(tick(2000)).toEqual([force]);
  expect(message(2010, 2, "grand", true)).toEqual([]);
});
