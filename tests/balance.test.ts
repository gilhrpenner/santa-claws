import { expect, test } from "vitest";
import { replay, rollCatch, step, runToTick, initialState, evaluateLanding } from "../shared/sim";
import { SLOTS } from "../shared/contract";
import { aim } from "./aim";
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
    const log = aim(i % SLOTS.length).grab();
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
  // Both players wind up independently towards one of the thirteen positions,
  // then the pilot grabs during the swing or shortly after it settles.
  let seed = 82,
    wins = 0;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 10000; i++) {
    const pilot = aim(Math.floor(random() * SLOTS.length));
    const opponent = aim(Math.floor(random() * SLOTS.length), 1);
    const tick = 48 + Math.floor(random() * 60);
    const log = [...pilot.grab(tick), ...opponent.log];
    if (rollCatch(replay({ seed: i, players: 2 }, log), random())) wins++;
  }
  console.info({ wins });
  expect(wins).toBeGreaterThan(4000);
  expect(wins).toBeLessThan(6000);
});

test("new players can nudge to brown paper, with tighter timing for stripes and gold", () => {
  // Six ticks either way (100 ms), with modest variation in settling time.
  let seed = 32;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const catches = [0, 0, 0, 0];
  const tries = [0, 0, 0, 0];
  for (let i = 0; i < 10000; i++) {
    const slot = i % SLOTS.length;
    const { tier, x, z } = SLOTS[slot];
    if (!x && !z) continue; // Don't give the novice free centre grabs.
    const shot = aim(slot, 0, () => Math.round(random() * 12 - 6));
    const tick = shot.log.at(-1)!.tick + 50 + Math.floor(random() * 60);
    const state = replay({ seed: i }, shot.grab(tick));
    if (evaluateLanding(state).slot === slot && rollCatch(state, random())) catches[tier]++;
    tries[tier]++;
  }
  const rates = catches.map((n, i) => (tries[i] ? n / tries[i] : 0));
  console.info({ brown: rates[1], stripes: rates[2], gold: rates[3] });
  expect(1 - (1 - rates[1]) ** 3).toBeGreaterThan(0.9);
  expect(rates[2]).toBeLessThan(rates[1] - 0.1);
  expect(rates[3]).toBeLessThan(rates[2] - 0.1);
});
