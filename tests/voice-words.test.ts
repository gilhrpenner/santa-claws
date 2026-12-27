import { expect, test } from "vitest";
import { commands } from "../src/voice/words";

test("accepts isolated commands, stretches, repeats, plausible clips and homophones", () => {
  expect(commands("LLEEEEFFT!!! Riiight, GRRAAABB!")).toEqual(["left", "right", "grab"]);
  expect(commands("leftleft right-right grabgrab")).toEqual(["left", "right", "grab"]);
  expect(commands("lef, righ, gra")).toEqual(["left", "right", "grab"]);
  expect(commands("lefft, write, rite, wright")).toEqual(["left", "right"]);
  expect(commands("L-e-f-t! ... grab")).toEqual(["left", "grab"]);
});

test("does not fuzzy-match ordinary words, short fragments, substrings, or phrases", () => {
  for (const speech of [
    "bright", "leftover", "alright", "copyright", "grabbed", "crab", "graph", "great",
    "grand", "raft", "grabby", "lift", "laughed", "g", "gr", "le", "ri", "ray", "rightful",
    "I left it right there", "write this down", "let's grab lunch", "bright light",
  ]) expect(commands(speech)).toEqual([]);
});

test("matches all four directions after a short lead-in, including depth clips and stretches", () => {
  expect(commands("Go leeeft!")).toEqual(["left"]);
  expect(commands("Santa, right")).toEqual(["right"]);
  expect(commands("Hey Santa, go FOOORRWAARRRDS!")).toEqual(["forward"]);
  expect(commands("Santa, BAAAACK!!!")).toEqual(["back"]);
  expect(commands("forw forwar foward fourward forword forwardforward")).toEqual(["forward"]);
  expect(commands("bac bak bck backward backwards backback")).toEqual(["back"]);
  expect(commands("Go forward grab!")).toEqual(["forward", "grab"]);
  expect(commands("Santa, grab")).toEqual(["grab"]);
  for (const speech of [
    "go grab lunch", "Santa is back", "Santa grab it", "you go left", "go gra", "go crab",
    "I look forward to it", "way back", "for", "four", "bag", "background", "forwarding",
  ]) expect(commands(speech)).toEqual([]);
});

test("accepts known mishearings only as a lone finished yell", () => {
  expect(commands("Leave.")).toEqual(["left"]);
  expect(commands("Let!")).toEqual(["left"]);
  expect(commands("Riot.")).toEqual(["right"]);
  expect(commands("Leave", false)).toEqual([]);
  for (const speech of ["leave me", "let's go", "go let", "leave grab", "constructor"])
    expect(commands(speech)).toEqual([]);
});
