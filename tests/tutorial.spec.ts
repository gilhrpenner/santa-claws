import { expect, test } from "@playwright/test";
import { emitHeard, stubVoice } from "./voiceFixture";

test("the tutorial loads on demand, closes and can lead straight to solo", async ({ page }) => {
  await stubVoice(page);
  await page.setViewportSize({ width: 375, height: 667 });
  let requests = 0;
  page.on("request", request => {
    if (request.url().includes("/video/how-to-play.mp4")) requests++;
  });
  await page.goto("/?view=flat");
  const tutorial = page.getByRole("button", { name: /How to play/ });
  await expect(tutorial).toBeVisible();
  expect(requests).toBe(0);
  await tutorial.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const video = dialog.locator("video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
  expect(requests).toBeGreaterThan(0);
  await expect(video).toHaveJSProperty("muted", true);
  await dialog.getByText("Skip").click();
  await expect(video).toHaveCount(0);
  await tutorial.click();
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 19.8; });
  await expect(dialog.getByText("Back to menu")).toBeVisible();
  await dialog.getByText("Play solo").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".arcade")).toBeVisible();
});

test("the landscape trailer loads on demand and closes without starting the mic", async ({ page }) => {
  await stubVoice(page, { warmUp: true });
  await page.goto("/?view=flat");
  await expect(page.locator("video")).toHaveCount(0);
  await page.getByRole("button", { name: "Watch trailer" }).click();
  const video = page.getByRole("dialog", { name: "Santa Claws trailer" }).locator("video");
  await expect(video).toHaveJSProperty("duration", 45);
  await expect(video).toHaveJSProperty("videoWidth", 1280);
  await expect(video).toHaveJSProperty("muted", true);
  await page.keyboard.press("Escape");
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Play solo" })).toBeVisible();
});

test("the video pauses voice practice and keeps completed commands", async ({ page }) => {
  await stubVoice(page, { warmUp: true });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  await emitHeard(page, { id: 1, yell: 1, words: [{ text: "left", word: "left" }], level: 1 });
  await expect(page.locator(".tutorial-step")).toContainText("1/5");
  await page.getByRole("button", { name: /How to play/ }).click();
  await emitHeard(page, { id: 2, yell: 2, words: [{ text: "right", word: "right" }], level: 1 });
  await page.getByRole("button", { name: "Back to voice tutorial" }).click();
  await expect(page.locator(".tutorial-step")).toContainText("1/5");
  await emitHeard(page, { id: 3, yell: 3, words: [{ text: "right", word: "right" }], level: 1 });
  await expect(page.locator(".tutorial-step")).toContainText("2/5");
});

for (const name of ["How to play", "Watch trailer"]) {
  test(name + " dismisses on backdrop or Escape with the video focused", async ({ page }) => {
    await page.goto("/?view=flat");
    const open = page.getByRole("button", { name: new RegExp(name) });
    const dialog = page.getByRole("dialog");
    await open.click();
    await dialog.locator("video").click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(dialog).toHaveCount(0);
    await open.press("Enter");
    await dialog.locator("video").focus();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
  });

  test(name + " keeps controls and actions below the captioned picture", async ({ page }) => {
    await page.goto("/?view=flat");
    await page.getByRole("button", { name: new RegExp(name) }).click();
    const dialog = page.getByRole("dialog");
    for (const [width, height] of [[1440, 900], [375, 667], [667, 375]]) {
      await page.setViewportSize({ width, height });
      const video = (await dialog.locator("video").boundingBox())!;
      expect(video.height - video.width * 9 / 16).toBeGreaterThanOrEqual(75);
      for (const button of await dialog.getByRole("button").all()) {
        const box = (await button.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(video.y + video.height);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
      }
    }
  });
}
