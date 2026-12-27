import { expect, test, type Page } from "@playwright/test";
import type { Word } from "../shared/contract";
import { emitHeard, stubVoice } from "./voiceFixture";

const words: [string, Word][] = [["left", "left"], ["right", "right"], ["front", "back"], ["back", "forward"], ["grab", "grab"]];

/** Plays through the warm-up, and stops as the announcer takes over. */
async function warmUp(page: Page, muted = false) {
  if (muted) await page.addInitScript(() => localStorage.setItem("santa-claws.muted", "1"));
  await page.clock.install();
  await stubVoice(page, { warmUp: true });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.getByRole("region", { name: "How to control Santa" })).toBeVisible();
  // Freeze time, so slow machines see the same countdown.
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 100));
  await emitHeard(page, ...words.map(([text, word], i) => ({
    id: i + 1, yell: i + 1, words: [{ text, word }], level: 0.6,
  })));
  await expect(page.getByText("All set! Get ready.")).toBeVisible();
  await page.clock.runFor(850);
  await expect(page.getByRole("button", { name: "Skip" })).toBeVisible();
  await page.evaluate(async (url) => {
    const { loadClip } = (await import(url)) as typeof import("../src/sound/announcer");
    await loadClip("intro");
  }, "/src/sound/announcer.ts");
  await page.clock.runFor(40);
}

const listening = (page: Page) => page.evaluate(() => typeof Reflect.get(window, "dispatchInput") === "function");
const voices = (page: Page) =>
  page.evaluate(async (url) => {
    const { sound } = (await import(url)) as typeof import("../src/sound/session");
    return sound.mixer?.active ?? 0;
  }, "/src/sound/session.ts");

test("the announcer counts in the first round while the mic and the turn wait", async ({ page }) => {
  await warmUp(page);
  const arcade = page.locator(".arcade");
  const announcer = page.locator(".announcer");
  await expect(announcer).toHaveAttribute("data-clip", "intro");
  await page.clock.runFor(400);
  await expect.poll(() => voices(page)).toBeGreaterThan(0);
  await expect(announcer.locator("[data-said]").first()).toHaveText("left");
  for (const [ms, show] of [[2500, "Good luck!"], [500, "3"], [700, "2"], [700, "1"], [700, "Go!"]] as const) {
    await page.clock.runFor(ms);
    await expect(announcer.locator("strong")).toHaveText(show);
    // Nothing he says can be heard as a command, and no turn is running yet.
    expect(await listening(page)).toBe(false);
    await expect(arcade).toHaveAttribute("data-phase", "attract");
    await expect(page.locator(".time")).toHaveText("★");
  }
  await expect(page.getByRole("button", { name: "Mute game sound" })).toBeInViewport({ ratio: 1 });
  await expect(announcer.getByRole("status")).toBeEmpty();
  await page.clock.runFor(700);
  await expect(arcade).toHaveAttribute("data-phase", "aiming");
  await expect(announcer).toHaveCount(0);
  expect(await listening(page)).toBe(true);
  // The whole turn is left.
  await expect(page.locator(".time")).toHaveText("20s");
});

test("mute keeps the countdown on time and silent, and Skip starts the turn", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await warmUp(page, true);
  const announcer = page.locator(".announcer");
  await expect(announcer.getByRole("status")).toHaveText("Get ready. Starting in a few seconds.");
  await page.clock.runFor(3500);
  await expect(announcer.locator("strong")).toHaveText("3");
  await expect(announcer.locator("strong")).toHaveCSS("animation-name", "none");
  expect(await voices(page)).toBe(0);
  // Unmuting joins the sentence where it is, and muting cuts it off at once.
  await page.getByRole("button", { name: "Unmute game sound" }).click();
  await page.clock.runFor(100);
  await expect.poll(async () => { await page.clock.runFor(20); return voices(page); }).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Mute game sound" }).click();
  expect(await voices(page)).toBe(0);
  await page.getByRole("button", { name: "Skip" }).click();
  await page.clock.runFor(100);
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
  await expect(announcer).toHaveCount(0);
});

test("the voice carries on after the game clears its sounds", async ({ page }) => {
  await warmUp(page);
  await page.clock.runFor(300);
  await expect.poll(() => voices(page)).toBeGreaterThan(0);
  for (const how of ["clear", "level"] as const) {
    const left = await page.evaluate(async ([url, how]) => {
      const { sound } = (await import(url)) as typeof import("../src/sound/session");
      if (how === "clear") sound.mixer!.clear();
      else {
        sound.mixer!.update(1, {});
        sound.mixer!.update(0.045, {});
      }
      return sound.mixer!.active;
    }, ["/src/sound/session.ts", how] as const);
    expect(left).toBe(0);
    await page.clock.runFor(40);
    expect(await voices(page)).toBe(1);
  }
});

test("a missing recording does not hold up play", async ({ page }) => {
  await page.route("**/clips/*.mp3*", (route) => route.abort());
  await warmUp(page);
  await page.clock.runFor(3500);
  await expect(page.locator(".announcer strong")).toHaveText("3");
  await page.clock.runFor(3000);
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
});

test("live calls never start a yell by themselves, nor drown the player's", async ({ page }) => {
  await page.goto("/?demo=sound&view=flat");
  const report = await page.evaluate(async (url) => {
    const { calls } = (await import(url)) as typeof import("./soundRender");
    return calls();
  }, "/tests/soundRender.ts");
  expect(report.intro.peak).toBeLessThan(0.8);
  // Silence by the time the mic opens.
  expect(report.after.peak).toBeLessThan(0.0001);
  for (const setup of ["one", "crowd", "quiet"]) {
    expect(Math.max(...report.live[setup])).toBe(0);
    // One word a second for seven seconds, with the calls and the busiest noise on top.
    expect(Math.min(...report.live[setup + "Heard"])).toBeGreaterThanOrEqual(6);
  }
});
