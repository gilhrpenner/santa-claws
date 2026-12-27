import { expect, test } from "vitest";
import { Trial, scoreRows, type Score } from "../src/game/drills";

test("a delayed command, local meter and false grab are measured independently", () => {
  const trial = new Trial("words", 0, "voice", 0);
  trial.meter({ label: "talk", level: 0.5 }, 50);
  trial.frame(66);
  trial.input({ kind: "hold", yell: 1, level: 0.5 }, 100);
  trial.input({ kind: "end", yell: 1 }, 380);
  trial.input({ kind: "word", word: "grab", yell: 1 }, 650);
  trial.frame(680);
  expect(trial.score).toMatchObject({ correct: false, localMs: 16, wordMs: 550, falseGrab: true });
  const rows = scoreRows([trial.score!]);
  expect(rows.find((r) => r[0] === "False grabs")?.[1]).toBe("1/1");
  expect(rows.find((r) => r[0] === "Word p90")?.[1]).toBe("550 ms");
});

test("the level drill compares the loudest observed label to the prompt", () => {
  const trial = new Trial("levels", 1, "voice", 0);
  trial.input({ kind: "hold", yell: 1, level: 1 }, 80);
  trial.meter({ label: "talk", level: 0.5 }, 105);
  trial.meter({ label: "whisper", level: 0.2 }, 130);
  trial.input({ kind: "end", yell: 1 }, 180);
  trial.frame(700);
  expect(trial.score?.correct).toBe(true);
});

test("combo requires both commands in order and a long enough hold", () => {
  for (const held of [400, 650]) {
    const trial = new Trial("combo", 0, "voice", 0);
    trial.input({ kind: "hold", yell: 1, level: 1 }, 0);
    trial.input({ kind: "word", word: "left", yell: 1 }, 300);
    trial.input({ kind: "end", yell: 1 }, held);
    trial.input({ kind: "word", word: "grab", yell: 1 }, held + 100);
    trial.frame(held + 150);
    expect(trial.score?.correct).toBe(held >= 500);
  }
});

test("no voice hit ratio without a complete keyboard baseline and ten actual attempts", () => {
  const keys: Score[] = Array.from({ length: 10 }, (_, i) => ({
    drill: "targets",
    control: "keys",
    correct: i < 8,
  }));
  const voice: Score[] = keys.map((s, i) => ({ ...s, control: "voice", correct: i < 6 }));
  function ratio(scores: Score[]) {
    return scoreRows(scores).find((r) => r[0] === "Voice / keys")?.[1];
  }
  expect(ratio(keys)).toBe("—");
  expect(ratio([...keys, ...voice].slice(1))).toBe("—");
  expect(ratio([...keys, ...voice])).toBe("75%");
});

test("talk and scream both cover every word and target practice covers both axes", () => {
  const trials = Array.from({ length: 50 }, (_, i) => new Trial("words", i, "voice", 0));
  for (const expected of ["left", "right", "forward", "back", "grab"]) {
    for (const level of ["talk", "scream"]) {
      expect(trials.filter((t) => t.expected === expected && t.level === level)).toHaveLength(5);
    }
  }
  const targets = Array.from({ length: 10 }, (_, i) => new Trial("targets", i, "keys", 0).target);
  expect(new Set(targets)).toEqual(new Set([2, 6, 7, 8, 10]));
});
