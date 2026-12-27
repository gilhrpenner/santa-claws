import { expect, type Page } from "@playwright/test";
import type { Heard, YellEvent } from "../shared/contract";

/**
 * Inject controller events only. No real mic, token, recognition socket or recording. The mic is
 * ready at once, unless a test wants the warm-up words first.
 */
export async function stubVoice(page: Page, { warmUp = false } = {}) {
  await page.route("**/src/voice/index.ts*", (route) => route.fulfill({
    contentType: "text/javascript",
    body: `export function createVoiceController(handlers) {
      let tuned = ${!warmUp};
      window.dispatchHeard = handlers.onHeard;
      window.dispatchStatus = handlers.onStatus;
      return {
        start: async () => handlers.onStatus(tuned ? "ready" : "calibrating"),
        warmUp() { window.warmUps = (window.warmUps ?? 0) + 1 },
        endWarmUp() { handlers.onStatus("ready"); return {} },
        tune() { tuned = true },
        beginTurn() { window.dispatchInput = handlers.onEvent },
        endTurn() { delete window.dispatchInput },
        stop: async () => { delete window.dispatchInput },
      };
    }`,
  }));
}

export async function emitVoice(page: Page, ...events: YellEvent[]) {
  // The game clock can be paused. Poll from the runner instead of waiting for a browser frame.
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, "dispatchInput"))).toBe("function");
  await page.evaluate((list) => {
    const emit = Reflect.get(window, "dispatchInput");
    for (const event of list) emit(event);
  }, events);
}

/** Scripted words only: what the recogniser would have made of a yell. */
export async function emitHeard(page: Page, ...list: Heard[]) {
  await page.waitForFunction(() => typeof Reflect.get(window, "dispatchHeard") === "function");
  await page.evaluate((heard) => {
    const emit = Reflect.get(window, "dispatchHeard");
    for (const item of heard) emit(item);
  }, list);
}
