import { expect, test } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { loadEnv } from "vite";
import { api } from "../convex/_generated/api";
import { SLOTS } from "../shared/contract";
import { freshPile } from "../shared/pile";
import { dealPartners, partnerFor } from "../src/partners";
import { aim } from "./aim";
import { stubVoice } from "./voiceFixture";

test("a reload keeps the caught ball, before and during its jackpot round", async ({ page }) => {
  // Catch a chosen ball through the API. The page then opens in the middle of that turn.
  const client = new ConvexHttpClient(loadEnv("development", process.cwd()).VITE_CONVEX_URL!);
  const playerKey = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  await client.mutation(api.players.join, { playerKey });
  const slot = SLOTS.findIndex(({ tier }) => tier === 1);
  const { id, seed, pile } = await client.mutation(api.turns.startTurn, { playerKey, pile: freshPile() });
  const log = aim(slot, { seed, pile }).grab();
  await page.waitForTimeout((log.at(-1)!.tick * 1000) / 60);
  const result = await client.mutation(api.turns.finishSolo, { playerKey, turnId: id, log });
  expect(result).toMatchObject({ status: "caught", slot });

  await stubVoice(page);
  await page.addInitScript((key) => localStorage.setItem("santa-claws.player", key), playerKey);
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  const { src, color } = partnerFor(dealPartners(pile)[slot]!);
  /** Logo, colour and size of the ball in a capsule. */
  const looks = (name: string) =>
    page.locator(`[data-part=${name}] > g`).evaluate((ball) => [
      ball.querySelector("image")!.getAttribute("href"),
      ball.getAttribute("fill"),
      ball.getAttribute("transform"),
    ]);
  await page.getByRole("button", { name: "Try for jackpot" }).click();
  const arcade = page.locator(".arcade");
  await expect(arcade).toHaveAttribute("data-phase", "risking");
  const ball = await looks("box" + slot);
  expect(ball.slice(0, 2)).toEqual([src, color]);
  await expect.poll(() => looks("jackpot")).toEqual(ball);

  await page.reload();
  await page.getByRole("button", { name: "Enable mic" }).click();
  await expect(arcade).toHaveAttribute("data-phase", "risking");
  await expect.poll(() => looks("jackpot")).toEqual(ball);
});
