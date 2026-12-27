import { expect, test } from "vitest";
import { replay, rollCatch, step, runToTick, initialState } from "../shared/sim";
import type { Input } from "../shared/contract";
import { createSampleService } from "../src/game/service";

// Reproducible play styles. Aim at each band, then anticipate the next centre
// crossing of the glowing box with uniform timing error up to a quarter second.
test("10,000 solo turns offer a real tradeoff between always keeping and always risking", async () => {
  let seed = 37;
  function roll() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  let kept = 0,
    risked = 0,
    catches = 0,
    upgrades = 0;
  for (let i = 0; i < 10000; i++) {
    const api = createSampleService(roll);
    const { id } = await api.startTurn();
    const slot = i % 7;
    const ticks = [26, 17, 9, 0, 9, 17, 26][slot];
    const log: Input[] = [
      { tick: 0, kind: "hold", level: 1 },
      { tick: ticks, kind: "word", word: slot < 3 ? "left" : "right" },
      { tick: ticks, kind: "end" },
      { tick: ticks + 70, kind: "hold", level: 1, yell: 2 },
      { tick: ticks + 70, kind: "word", word: "grab", yell: 2 },
    ].map((e, seq) => ({ yell: 1, ...e, seq, player: 0, control: "keys" }) as Input);
    const result = await api.finishSolo(id, log);
    if (result.status !== "caught") continue;
    kept += result.prize.cents;
    catches++;
    if (!result.offer) {
      risked += result.prize.cents;
      continue;
    }
    const risk = initialState({ seed: await api.startRisk(id), mode: "risk" });
    let box = runToTick(risk, 15);
    while (!box.grabbed && Math.abs(box.jackpotX) > 0.01) box = step(box);
    const tick = box.tick + Math.round(roll() * 30 - 15);
    const prize = await api.finishRisk(id, [
      { player: 0, control: "keys", seq: 0, tick, yell: 1, kind: "hold", level: 1 },
      { player: 0, control: "keys", seq: 1, tick, yell: 1, kind: "word", word: "grab" },
    ]);
    if (prize) {
      if (prize.cents < 2 * result.prize.cents) throw new Error("Bad upgrade");
      risked += prize.cents;
      upgrades++;
    }
  }
  console.info({ catches, upgrades, kept, risked, ratio: risked / kept });
  expect(catches).toBeGreaterThan(6000);
  expect(risked / kept).toBeGreaterThan(0.85);
  expect(risked / kept).toBeLessThan(1.15);
});

test("an evenly matched room pilot catches roughly half their grabs", () => {
  // Both players wind up independently towards one of seven positions,
  // then the pilot grabs during the swing or shortly after it settles.
  let seed = 82,
    wins = 0;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 10000; i++) {
    const log: Input[] = [];
    for (const player of [0, 1]) {
      const distance = Math.floor(random() * 7) - 3;
      const tick = Math.round(Math.abs(distance) * 8.7);
      log.push(
        { player, tick: 0, seq: 0, control: "keys", yell: 1, kind: "hold", level: 1 },
        {
          player,
          tick,
          seq: 1,
          control: "keys",
          yell: 1,
          kind: "word",
          word: distance < 0 ? "left" : "right",
        },
        { player, tick, seq: 2, control: "keys", yell: 1, kind: "end" },
      );
    }
    const tick = 30 + Math.floor(random() * 60);
    log.push(
      { player: 0, tick, seq: 3, control: "keys", yell: 2, kind: "hold", level: 1 },
      { player: 0, tick, seq: 4, control: "keys", yell: 2, kind: "word", word: "grab" },
    );
    if (rollCatch(replay({ seed: i, players: 2 }, log), random())) wins++;
  }
  console.info({ wins });
  expect(wins).toBeGreaterThan(4000);
  expect(wins).toBeLessThan(6000);
});
