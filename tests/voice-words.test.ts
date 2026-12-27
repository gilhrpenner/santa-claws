import { expect, test } from "vitest";
import { decision, listen } from "../src/voice/words";

const commands = (text: string, final?: boolean) => listen(text, final).commands;

test("accepts isolated commands, stretches and repeats", () => {
  expect(commands("LLEEEEFFT!!! Riiight, GRRAAABB!")).toEqual(["left", "right", "grab"]);
  expect(commands("leftleft right-right grabgrab")).toEqual(["left", "left", "right", "right", "grab"]);
  expect(commands("lef, righ, gra")).toEqual([]);
  expect(commands("lefft, riight")).toEqual(["left", "right"]);
  expect(commands("L-e-f-t! ... grab")).toEqual(["left", "grab"]);
});

test("does not fuzzy-match ordinary words, short fragments, substrings, or phrases", () => {
  for (const speech of [
    "bright", "leftover", "alright", "copyright", "grabbed", "crab", "graph", "great",
    "grand", "raft", "grabby", "lift", "laughed", "g", "gr", "le", "ri", "ray", "rightful",
    "I left it right there", "write this down", "let's grab lunch", "bright light",
  ]) expect(commands(speech)).toEqual([]);
});

test("matches all four directions after a short lead-in, including stretched words", () => {
  expect(commands("Go leeeft!")).toEqual(["left"]);
  expect(commands("Santa, right")).toEqual(["right"]);
  expect(commands("Hey Santa, go FRROOOONNT!")).toEqual(["back"]);
  expect(commands("Santa, BAAAACK!!!")).toEqual(["forward"]);
  expect(commands("front frontfront")).toEqual(["back", "back", "back"]);
  expect(commands("back backback")).toEqual(["forward", "forward", "forward"]);
  expect(commands("Go front grab!")).toEqual(["back", "grab"]);
  expect(commands("Santa, grab")).toEqual(["grab"]);
  for (const speech of [
    "go grab lunch", "Santa is back", "Santa grab it", "you go left", "go gra", "go crab",
    "I am in front of it", "way back", "for", "four", "bag", "background", "frontier",
    "forward", "forwards", "backward", "backwards", "from",
  ]) expect(commands(speech)).toEqual([]);
});

test("similar sounding words stay visible as rejected input", () => {
  for (const text of ["leave", "let", "riot", "leaf", "font", "frond", "write", "rite", "wright", "gra", "constructor"]) {
    expect(listen(text)).toEqual({ commands: [], heard: [{ text, word: null }] });
  }
});

test("shows each heard word, valid only when it counted", () => {
  const heard = (text: string, final?: boolean) =>
    listen(text, final).heard.map(({ text, word }) => (word ? text.toUpperCase() : text));
  expect(heard("Leeeft!")).toEqual(["LEFT"]);
  expect(heard("Leave.")).toEqual(["leave"]);
  expect(heard("go front, grab")).toEqual(["go", "FRONT", "GRAB"]);
  expect(heard("Forward!")).toEqual(["forward"]);
  expect(heard("let's grab lunch")).toEqual(["let's", "grab", "lunch"]);
  // Partials still being recognised show only what already moved him.
  expect(heard("hmm", false)).toEqual([]);
  expect(heard("go", false)).toEqual([]);
  expect(heard("fron", false)).toEqual([]);
  expect(heard("left gra", false)).toEqual(["LEFT"]);
  expect(heard("")).toEqual([]);
});

test("joined commands keep each shove and only one final drop", () => {
  expect(commands("leftleftleftgrab", false)).toEqual(["left", "left", "left"]);
  expect(commands("leftleftleftgrabgrab")).toEqual(["left", "left", "left", "grab"]);
  expect(commands("leftgrabbed")).toEqual([]);
  expect(commands("leftleftover")).toEqual([]);
});

test("only complete choice labels can decide a card", () => {
  expect(decision(" Keep IT! ")).toBe("keep");
  expect(decision("TRY   FOR Jackpot.")).toBe("jackpot");
  for (const text of ["keep", "jackpot", "try it", "go for jackpot", "grab", "don't keep it",
    "keep it or try for jackpot", "try for jackpot please", "I won't try for jackpot", "keep it 2"]) {
    expect(decision(text)).toBeUndefined();
  }
});
