import { expect, test, type Page } from "@playwright/test";
import type { HeardWord } from "../shared/contract";
import { emitHeard, stubVoice } from "./voiceFixture";

const valid = (text: string, word: HeardWord["word"]) => ({ text, word });
const other = (text: string) => ({ text, word: null });

async function open(page: Page, warmUp = false) {
  await page.clock.install();
  await stubVoice(page, { warmUp });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
}

test("the words of a yell show for a moment in the colour of its loudness", async ({ page }) => {
  await open(page);
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
  const words = page.locator(".heard > *");
  await expect(words).toHaveCount(0);
  // Screen readers must not speak commands into the open mic.
  await expect(page.locator(".heard")).toHaveAttribute("aria-hidden", "true");
  for (const [id, text, word, level, heat] of [
    [1, "left", "left", 0.2, "green"], [2, "right", "right", 0.6, "yellow"],
    [3, "front", "back", 0.8, "orange"], [4, "back", "forward", 1, "red"], [5, "grab", "grab", 0.4, "green"],
  ] as const) {
    await emitHeard(page, { id, yell: id, words: [valid(text, word)], level });
    await expect(words.last()).toHaveText(text);
    await expect(words.last()).toHaveAttribute("data-heat", heat);
  }
  await emitHeard(page, { id: 6, yell: 6, words: [valid("left", "left")], level: 0.4 });
  await emitHeard(page, { id: 6, yell: 6, words: [valid("left", "left")], level: 1 });
  await expect(words.last()).toHaveAttribute("data-heat", "red");
  await expect(words).toHaveCount(4);

  await emitHeard(page, { id: 7, yell: 7, words: [other("forward"), other("a".repeat(40))], level: 1 });
  const ignored = page.locator(".heard s");
  await expect(ignored).toHaveText(["forward", "a".repeat(14)]);
  await expect(ignored.first()).toHaveCSS("text-decoration-line", "line-through");
  await expect(ignored.first()).toHaveCSS("color", "rgb(205, 211, 222)");

  await page.clock.runFor(2000);
  await expect(words).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])))
    .not.toContain("forward");
});

test("play starts once all four directions and grab were said", async ({ page }) => {
  await open(page, true);
  const round = page.getByRole("region", { name: "How to control Santa" });
  await expect(round).toBeVisible();
  await expect(page.getByText("AssemblyAI recognizes your commands")).toBeVisible();
  await expect(round.getByText("Voice tutorial · 0/5")).toBeVisible();
  await expect(round.locator("[aria-current=step]")).toHaveText("left");
  await expect(round.getByRole("listitem")).toHaveText(["left", "right", "front", "back", "grab"]);
  await expect(page.locator(".arcade")).toHaveCount(0);
  const say = (id: number, text: string, word: HeardWord["word"], level = 0.6) =>
    emitHeard(page, { id, yell: id, words: [{ text, word }], level });
  await say(1, "back", "forward");
  await say(2, "forward", null);
  await say(3, "left", "left", 1);
  await say(4, "right", "right");
  await page.clock.runFor(3000);
  await expect(round.locator("[data-heard]")).toHaveText(["left heard", "right heard", "back heard"]);
  await expect(round.locator("[data-heat]")).toHaveCount(0);
  await expect(round).not.toContainText(/calibrat/i);
  await expect(round.locator(".tutorial-tip")).toContainText("toward the glass");
  await say(5, "front", "back", 0.2);
  await expect(round.locator("[aria-current=step]")).toHaveText("grab");
  await page.clock.runFor(1000);
  await expect(round).toBeVisible();
  await expect.poll(() => round.locator("[data-heard]").evaluateAll((els) =>
    new Set(els.map((el) => getComputedStyle(el).backgroundColor)).size)).toBe(1);
  await say(6, "grab", "grab");
  await page.clock.runFor(1000);
  await expect(page.locator(".announcer")).toBeVisible();
  await page.clock.runFor(7500);
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
});

test("nobody gets stuck in the warm-up", async ({ page }) => {
  await open(page, true);
  const skip = page.getByRole("button", { name: "Skip" });
  await expect(page.getByRole("region", { name: "How to control Santa" })).toBeVisible();
  await expect(skip).toHaveCount(0);
  await page.clock.runFor(6100);
  await skip.click();
  // The same button then skips the announcer.
  await expect(page.locator(".announcer")).toBeVisible();
  await skip.click();
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");

  await page.reload();
  await page.getByRole("button", { name: "Play solo" }).click();
  await emitHeard(page,
    { id: 1, yell: 1, words: [valid("left", "left"), valid("right", "right")], level: 0.6 });
  await expect(page.getByRole("region", { name: "How to control Santa" }).locator("[data-heard]")).toHaveCount(2);
  await page.clock.runFor(9100);
  await page.clock.runFor(7500);
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");

  await page.reload();
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.getByRole("region", { name: "How to control Santa" })).toBeVisible();
  await page.clock.runFor(60_100);
  await expect(page.getByRole("button", { name: "Enable mic" })).toBeVisible();
});

test("two loud commands stay whole on a narrow phone as their volume changes", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await open(page);
  const words = page.locator(".heard b");
  for (const [id, level] of [[1, 0.4], [2, 0.8], [1, 1], [2, 1]] as const) {
    await emitHeard(page, { id, yell: id, words: [valid("front", "back")], level });
  }
  await expect(words).toHaveCount(2);
  await page.clock.runFor(400);
  expect(await words.evaluateAll(nodes => nodes.every(node => {
    const rect = node.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(node);
    const ink = text.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && ink.left >= rect.left - 1 &&
      ink.right <= rect.right + 1 && text.getClientRects().length === 1 &&
      getComputedStyle(node).filter === "none";
  }))).toBe(true);
});

test("an unanswered mic prompt can be retried without a reload", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    let first = true;
    Object.defineProperty(navigator, "mediaDevices", { value: {
      getUserMedia: async () => {
        if (first) {
          first = false;
          return new Promise(() => {});
        }
        throw new DOMException("", "NotAllowedError");
      },
    } });
  });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.getByRole("button", { name: /Allow mic access/ })).toBeDisabled();
  await page.clock.fastForward(30_100);
  await page.getByRole("button", { name: "Retry mic" }).click();
  await expect(page.getByRole("alert")).toContainText("Allow microphone access");
  await expect(page.getByRole("button", { name: "Retry mic" })).toBeEnabled();
});
