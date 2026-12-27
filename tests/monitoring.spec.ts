import { expect, test } from "@playwright/test";
import { capture, hide, metrics, parse } from "./telemetryFixture";
import { emitHeard, emitVoice, stubVoice } from "./voiceFixture";

test("a solo turn reports the mic, recognition, frames and the grab, and nothing private", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-10T12:00:00Z") });
  await stubVoice(page);
  const bodies = await capture(page);
  await page.goto("/?view=flat&secret=PRIVATE_SENTINEL");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await emitHeard(page, { id: 1, yell: 1, level: 1, words: [{ text: "PRIVATE_SENTINEL", word: null }] });
  await emitVoice(page, { kind: "hold", yell: 1, level: 0.6 });
  await page.clock.runFor(500);
  await emitVoice(page, { kind: "word", yell: 1, word: "right" }, { kind: "end", yell: 1 });
  await page.clock.runFor(12_600);
  await page.keyboard.press("Space");
  await page.clock.runFor(100);
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "plunging");
  // An error with speech in it still arrives, without the speech.
  await page.evaluate(() => reportError(new TypeError("PRIVATE_SENTINEL")));
  await page.clock.runFor(100);
  await hide(page);
  await page.clock.runFor(100);

  await expect.poll(() => metrics(bodies).map(({ name }) => name).sort()).toEqual([
    "game.grab", "render.frame_rate", "render.frame_time_p95", "voice.microphone", "voice.recognition_latency",
  ]);
  const sent = metrics(bodies);
  const one = (name: string) => sent.find((metric) => metric.name === name)!;
  expect(one("voice.microphone").labels).toEqual({ mode: "solo", result: "ready", stage: "live" });
  expect(one("voice.recognition_latency").labels).toEqual({ mode: "solo" });
  expect(one("voice.recognition_latency").value).toBeGreaterThanOrEqual(500);
  expect(one("voice.recognition_latency").value).toBeLessThan(600);
  expect(one("game.grab").labels).toEqual({
    mode: "solo", round: "regular", result: expect.stringMatching(/^(caught|slipped|miss)$/),
  });
  expect(one("render.frame_rate").labels).toEqual({ mode: "solo", renderer: "flat" });
  expect(one("render.frame_rate").value).toBeGreaterThan(50);
  expect(new Set(sent.map(({ trace }) => trace)).size).toBe(sent.length);

  await expect.poll(() => parse(bodies).filter(([, item]) => item.type === "event").length).toBe(1);
  const [, , error] = parse(bodies).find(([, item]) => item.type === "event")!;
  expect(error.exception.values).toMatchObject([{ type: "TypeError", value: "Santa Claws application error" }]);
  expect(bodies.join()).not.toMatch(/PRIVATE_SENTINEL|127\.0\.0\.1|view=flat|santa-claws\.player/);
});

test("a refused permission is reported as a microphone failure", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("PRIVATE_SENTINEL", "NotAllowedError"));
  });
  const bodies = await capture(page);
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.getByRole("button", { name: "Retry mic" })).toBeVisible();
  await hide(page);
  await expect.poll(() => metrics(bodies).map(({ name, labels }) => ({ name, ...labels }))).toEqual([
    { name: "voice.microphone", mode: "solo", result: "denied", stage: "asking" },
  ]);
  expect(bodies.join()).not.toContain("PRIVATE_SENTINEL");
});

test("3D readiness reports once after the machine appears", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Needs WebGL 2");
  const bodies = await capture(page);
  await page.goto("/");
  await expect(page.locator("canvas[style*='opacity: 1']")).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await hide(page);
  const timings = () => metrics(bodies).filter(metric => metric.name === "render.scene_ready");
  await expect.poll(() => timings().length).toBe(1);
  expect(timings()[0]!.value).toBeGreaterThan(0);
  expect(timings()[0]!.labels).toEqual({ renderer: expect.stringMatching(/^(low|high)$/) });
});
