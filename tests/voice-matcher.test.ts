import { expect, test } from "vitest";
import { Matcher, type Signal } from "../src/voice/matcher";
import type { Word } from "../shared/contract";

function play(followUpGrab = true) {
  const matcher = new Matcher(700);
  const send = (at: number, signal: Signal) => matcher.dispatch(at, signal);
  const message = (at: number, order: number, transcript: string, final = false, socket = 1) =>
    send(at, { kind: "message", socket, turn_order: order, end_of_turn: final, transcript });
  send(0, { kind: "socket", socket: 1 });
  send(0, { kind: "turn", turnId: "a", followUpGrab });
  return {
    matcher, send, message,
    start: (at: number) => send(at, { kind: "start", level: 0.6 }),
    end: (at: number) => send(at, { kind: "end" }),
    tick: (at: number) => send(at, { kind: "tick" }),
  };
}

const force = { kind: "ForceEndpoint" };
const mute = { kind: "silence", on: true };
const word = (yell: number, word: Word) => ({ kind: "word", yell, word });
const isWord = (effect: { kind: string }) => effect.kind === "word";

test("reacts immediately, ignores changed partials and repeated words, ends early", () => {
  const { start, send, message, end, matcher } = play();
  expect(start(0)).toEqual([{ kind: "hold", yell: 1, level: 0.6 }, { kind: "silence", on: false }]);
  expect(message(90, 0, "hmm")).toEqual([]);
  expect(message(160, 0, "LEEEEFT")).toEqual([word(1, "left")]);
  expect(message(230, 0, "right")).toEqual([]);
  expect(send(280, { kind: "level", level: 1 })).toEqual([{ kind: "hold", yell: 1, level: 1 }]);
  expect(end(350)).toEqual([{ kind: "end", yell: 1 }, force, mute]);
  expect(message(380, 0, "left, left!", true)).toEqual([]);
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
  expect(matcher.queue).toEqual(["yell", "grab-only"]);
  expect(message(760, 0, "left", true)).toEqual([word(1, "left")]);
  expect(message(810, 1, "right")).toEqual([]);
  expect(message(890, 1, "grab")).toEqual([]);
  expect(end(980)).toEqual([{ kind: "end", yell: 1 }, force, mute]);
  expect(message(1020, 1, "grab", true)).toEqual([word(1, "grab")]);
  start(1100); end(1600);
  expect(message(1700, 2, "left grab", true)).toEqual([word(2, "left"), word(2, "grab")]);
});

test("no follow-up stream or grab for a saboteur, but holds continue", () => {
  const { start, send, end, tick, message } = play(false);
  start(0);
  expect(tick(700)).toEqual([force, mute]);
  expect(message(720, 0, "left grab", true)).toEqual([word(1, "left")]);
  expect(send(800, { kind: "level", level: 1 })).toEqual([{ kind: "hold", yell: 1, level: 1 }]);
  expect(end(900)).toEqual([{ kind: "end", yell: 1 }]);
});

test("quick depth yells stay independent and a prefixed partial cannot end the turn", () => {
  const { start, end, message } = play();
  start(0);
  expect(message(90, 0, "go forw")).toEqual([]);
  expect(message(120, 0, "go forwards")).toEqual([word(1, "forward")]);
  end(180);
  start(250);
  expect(message(260, 0, "go forward", true)).toEqual([]);
  expect(message(300, 1, "Santa, baaaack")).toEqual([word(2, "back")]);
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
