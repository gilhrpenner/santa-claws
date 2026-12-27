import { expect, test, vi } from "vitest";
import { SoloRun } from "../src/game/solo";
import { createSampleService, type SoloService } from "../src/game/service";

async function restoredCard(withOffer = true) {
  let elapsed = 0;
  const keep = vi.fn(async () => {});
  const startRisk = vi.fn(async () => 0);
  const service: SoloService = {
    ...createSampleService(),
    startRisk,
    keep,
    async startTurn() {
      return {
        id: "turn", seed: 1, restockMs: [],
        snapshot: {
          phase: "deciding", elapsedMs: 119_000, canes: 9, haul: 0, prizes: [],
          decision: {
            status: "caught",
            prize: { cents: 100, name: "Sample", color: "#fff", shape: "mug" },
            offer: withOffer ? { min: 200, max: 300 } : null,
          },
        },
      };
    },
  };
  const run = new SoloRun(service, () => elapsed);
  run.start();
  await Promise.resolve();
  await Promise.resolve();
  expect(run.phase).toBe("deciding");
  return { run, keep, startRisk, expire() { elapsed = 1000; } };
}

test("voice cannot trade a card with no jackpot offer", async () => {
  const { run, keep, startRisk } = await restoredCard(false);
  run.choose("jackpot");
  expect(startRisk).not.toHaveBeenCalled();
  expect(keep).not.toHaveBeenCalled();
  run.choose("keep");
  expect(keep).toHaveBeenCalledTimes(1);
});

test("voice cannot override a button, a pending retry, or an expired card", async () => {
  const { run, keep, startRisk } = await restoredCard();
  keep.mockRejectedValueOnce(new Error("offline"));
  run.keep();
  run.choose("jackpot");
  await Promise.resolve();
  await Promise.resolve();
  expect(run.retry).toBeDefined();
  run.choose("jackpot");
  expect(startRisk).not.toHaveBeenCalled();
  const next = await restoredCard();
  next.expire();
  next.run.choose("jackpot");
  expect(next.startRisk).not.toHaveBeenCalled();
  next.run.frame();
  expect(next.keep).toHaveBeenCalledTimes(1);
});
