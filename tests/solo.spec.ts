import { emitVoice, stubVoice } from "./voiceFixture";
import { test, expect } from "@playwright/test";
import { PHASE_MS, UPGRADE_MS } from "../shared/timing";

for (const mode of ["space", "touch"] as const) {
  test.describe(mode, () => {
    test.use({
      hasTouch: mode === "touch",
      viewport: mode === "touch" ? { width: 375, height: 740 } : { width: 1200, height: 800 },
    });
    test("full flat run, free risk, summary and restart", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.name));
      page.on("request", (req) => {
        if (/GameScene|react[_-]three/.test(req.url())) errors.push("WebGL");
      });
      const start = new Date("2026-12-10T12:00:00Z");
      await page.clock.install({ time: start });
      // Fix the filling, the prize catalogue and jackpot motion for repeatable timing.
      await page.addInitScript(() => {
        Math.random = () => 0;
      });
      await stubVoice(page);
      await page.goto("/?view=flat");
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const tap = (name: string) => button(name).tap();
      const key = (name: string) => page.keyboard.press(name);
      const phase = (name: string) =>
        expect(page.locator(".arcade")).toHaveAttribute("data-phase", name);
      const skip = (ms: number) => page.clock.fastForward(ms);
      const nudge = async (word: "left" | "right" | "forward" | "back", level: number, words: number) => {
        await emitVoice(page, { kind: "hold", yell: 1, level });
        await skip(250);
        for (let pulse = 0; pulse < words; pulse++)
          await emitVoice(page, { kind: "word", yell: 1, word, pulse });
        await emitVoice(page, { kind: "end", yell: 1 });
      };
      const pressGrab = async () => {
        if (mode === "space") await key("Space");
        else await tap("Grab");
        await skip(40);
        await phase("plunging");
      };
      const grab = async (miss = false) => {
        await pressGrab();
        await expect(button("Skip")).toHaveCount(0);
        await skip(PHASE_MS.plunging + 20);
        await phase("grabbing");
        await skip(PHASE_MS.grabbing + 20);
        await phase("lifting");
        await skip(PHASE_MS.lifting + 30);
        if (miss) return;
        await phase("carrying");
        await skip(PHASE_MS.carrying + 20);
        await phase("dropping");
        await skip(PHASE_MS.dropping + 20);
      };
      if (mode === "space") {
        await expect(button("Play solo")).toBeFocused();
        // Autofocus happens during mount. Let StrictMode finish its effect cleanup before
        // firing Enter, just as a pointer action waits for a stable button.
        await button("Play solo").click({ trial: true });
        await key("Enter");
      } else await tap("Play solo");
      await phase("aiming");
      // Wait for the first voice turn to attach before freezing WebKit's animation clock.
      await page.waitForFunction(() => typeof Reflect.get(window, "dispatchInput") === "function");
      await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 300));
      await phase("aiming");
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.documentElement.scrollHeight <= innerHeight,
        ),
      ).toBe(true);

      for (let turn = 0; turn < 10; turn++) {
        await phase("aiming");
        await skip(40); // Paint the new controls before sending keyboard input.
        // With this seed he starts left of the centre present, out of reach of it.
        const directions = [
          ["right", 0.5, 3, 8],
          ["forward", 0.67, 3, 2],
          ["left", 0.6, 1, 6],
          ["back", 0.67, 3, 10],
        ] as const;
        const [word, level, words, slot] = directions[turn] ?? ["right", 0.4, 1, 7];
        await nudge(word, level, words);
        await skip(1250);
        await grab();
        await phase("unwrapping");
        await skip(40);
        await expect(page.locator(`[data-part=box${slot}]`)).toBeHidden();
        await expect(page.locator("[data-part=reveal]")).toBeVisible();
        await skip(PHASE_MS.unwrapping + 20);
        await phase("deciding");
        await expect(button("Keep it")).toBeFocused();
        if (turn === 0 || turn === 9) {
          if (mode === "space") {
            await key("ArrowRight");
            await key("Enter");
          } else await tap("Try for jackpot");
          await phase("risking");
          if (turn === 9) await skip(835);
          await grab(turn === 0);
          await phase(turn === 0 ? "coal" : "unwrapping");
          await skip(turn === 0 ? PHASE_MS.coal + 20 : UPGRADE_MS + 20);
        } else {
          if (mode === "space") await key("Enter");
          else await tap("Keep it");
          await skip(40);
        }
      }
      await expect(page.getByRole("heading", { name: "Your haul" })).toBeVisible();
      await expect(page.getByText("9 cards collected")).toBeVisible();
      if (mode === "space") await key("Enter");
      else await tap("One more go");
      // A new filling rains in first.
      await phase("attract");
      await skip(3000);
      await phase("attract");
      await skip(500);
      await phase("aiming");
      await expect(page.locator(".score").first()).toContainText("10");
      await expect(page.locator(".score").last()).toContainText("$0");
      await skip(40);
      await nudge("right", 0.4, 1);
      await skip(1250);
      await pressGrab();
      await expect(button("Skip")).toBeVisible();
      if (mode === "space") await key("Space");
      else await tap("Skip");
      await skip(40);
      await phase("unwrapping");
      expect(errors).toEqual([]);
    });
  });
}
