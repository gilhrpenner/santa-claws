import { expect, test } from "@playwright/test";
import { SLOTS } from "../shared/contract";
import { evaluateLanding, replay } from "../shared/sim";
import { PHASE_MS } from "../shared/timing";
import { dealPartners, partnerFor } from "../src/partners";
import { grab } from "./soloFixture";
import { stubVoice } from "./voiceFixture";

/** A filling whose first turn starts right above a small ball, so no steering is needed. */
const lucky = Array.from({ length: 4000 }, (_, i) => i / 4000).find((random) => {
  const seed = Math.floor(random * 2 ** 32);
  return [2, 10, 40, 70].every((tick) => {
    const { status, slot } = evaluateLanding(replay({ seed, pile: seed }, grab(tick)));
    return status === "caught" && slot !== 7 && SLOTS[slot!]!.tier < 3;
  });
});
if (lucky === undefined) throw new Error("No start lands right above a small ball");
const seed = Math.floor(lucky * 2 ** 32);
const slot = evaluateLanding(replay({ seed, pile: seed }, grab(2))).slot!;

test("the ball that was caught is the one that runs around for the jackpot", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-10T12:00:00Z") });
  await page.addInitScript((value) => {
    Math.random = () => value;
  }, lucky);
  await stubVoice(page);
  await page.goto("/?view=flat");
  const phase = (name: string) =>
    expect(page.locator(".arcade")).toHaveAttribute("data-phase", name);
  const part = (name: string) => page.locator(`[data-part=${name}]`);
  /** Logo, colour and size of the ball in a capsule. */
  const looks = (name: string) =>
    page.locator(`[data-part=${name}] > g`).evaluate((ball) => [
      ball.querySelector("image")!.getAttribute("href"),
      ball.getAttribute("fill"),
      ball.getAttribute("transform"),
    ]);
  const fly = async (...phases: (keyof typeof PHASE_MS)[]) => {
    for (const name of phases) {
      await phase(name);
      await page.clock.fastForward(PHASE_MS[name] + 20);
    }
  };

  await page.getByRole("button", { name: "Play solo" }).click();
  await phase("aiming");
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 300));
  const { src, color } = partnerFor(dealPartners(seed)[slot]!);
  const caught = await looks("box" + slot);
  expect(caught.slice(0, 2)).toEqual([src, color]);
  await page.keyboard.press("Space");
  await page.clock.fastForward(40);
  await fly("plunging", "grabbing", "lifting", "carrying", "dropping");
  await phase("unwrapping");
  await page.clock.fastForward(40);
  await expect(part("box" + slot)).toBeHidden();
  await expect(part("front").locator("image")).toHaveAttribute("href", src);
  await page.clock.fastForward(PHASE_MS.unwrapping);
  await phase("deciding");

  await page.getByRole("button", { name: "Try for jackpot" }).click();
  await phase("risking");
  await page.clock.fastForward(40);
  await expect(part("jackpot")).toBeVisible();
  expect(await looks("jackpot")).toEqual(caught);
  expect(await looks("held")).toEqual(caught);
});
