import { test, expect } from "@playwright/test";

for (const mode of ["keyboard", "touch"] as const) {
  test.describe(mode, () => {
    test.use({
      hasTouch: mode === "touch",
      viewport: mode === "touch" ? { width: 375, height: 740 } : { width: 1200, height: 800 },
    });
    test("full flat run, free risk, summary and restart", async ({ page, browserName }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.name));
      page.on("request", (req) => {
        if (/GameScene|react[_-]three/.test(req.url())) errors.push("WebGL");
      });
      const start = new Date("2026-12-10T12:00:00Z");
      await page.clock.install({ time: start });
      // Fix the sample service's roll so every run exercises the choice and both risk outcomes.
      await page.addInitScript(() => {
        Math.random = () => 0;
      });
      await page.goto("/?view=flat");
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const tap = (name: string) => button(name).tap();
      const key = (name: string) => page.keyboard.press(name);
      const phase = (name: string) =>
        expect(page.locator(".arcade")).toHaveAttribute("data-phase", name);
      const skip = (ms: number) => page.clock.fastForward(ms);
      // Playwright's cross-browser touchscreen can tap but can't hold.
      // Exercise sustained, native touch events in Chromium as well.
      const touch =
        mode === "touch" && browserName === "chromium"
          ? await page.context().newCDPSession(page)
          : null;
      const nudge = async (dir: string, code: string, ms: number) => {
        if (touch) {
          const box = (await button(dir).boundingBox())!;
          await touch.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
          });
          await skip(ms);
          await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        } else if (mode === "keyboard") {
          await page.keyboard.down(code);
          await expect(button(dir)).toHaveAttribute("aria-pressed", "true");
          await skip(ms);
          await page.keyboard.up(code);
        } else await tap(dir);
      };
      const pressGrab = async () => {
        if (mode === "keyboard") await key("Space");
        else await tap("Grab");
        await skip(40);
        await phase("plunging");
      };
      const grab = async (miss = false) => {
        await pressGrab();
        await expect(button("Skip")).toHaveCount(0);
        await skip(470);
        await phase("grabbing");
        await skip(320);
        await phase("lifting");
        await skip(780);
        if (miss) return;
        await phase("carrying");
        await skip(1320);
        await phase("dropping");
        await skip(720);
      };
      if (mode === "keyboard") {
        await expect(button("Play without mic")).toBeFocused();
        await key("Enter");
      } else await tap("Play without mic");
      await phase("aiming");
      await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 80));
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
        const directions = [
          ["Right", "ArrowRight", 250, 8],
          ["Forward", "ArrowUp", 300, 2],
          ["Left", "ArrowLeft", 250, 6],
          ["Back", "ArrowDown", 300, 10],
        ] as const;
        if (turn < directions.length) {
          const [dir, code, ms] = directions[turn];
          await nudge(dir, code, ms);
        }
        if (turn === 4 && mode === "keyboard") {
          // A rolling key change should fire the first charge, then the second.
          await page.keyboard.down("d");
          await skip(250);
          await page.keyboard.down("w");
          await page.keyboard.up("d");
          await skip(300);
          await page.keyboard.up("w");
        }
        await skip(1250);
        await grab();
        await phase("unwrapping");
        if (mode === "keyboard" || touch) {
          const slot = directions[turn]?.[3] ?? (turn === 4 && mode === "keyboard" ? 3 : 7);
          await skip(40);
          await expect(page.locator(`[data-part=box${slot}]`)).toBeHidden();
        }
        await skip(800);
        await phase("deciding");
        await expect(button("Keep it")).toBeFocused();
        if (turn === 0 || turn === 9) {
          if (mode === "keyboard") {
            await key("ArrowRight");
            await key("Enter");
          } else await tap("Feed the claw");
          await phase("risking");
          if (turn === 9) await skip(835);
          await grab(turn === 0);
          await phase(turn === 0 ? "coal" : "unwrapping");
          await skip(1750);
        } else {
          if (mode === "keyboard") await key("Enter");
          else await tap("Keep it");
          await skip(40);
        }
      }
      await expect(page.getByRole("heading", { name: "Your haul" })).toBeVisible();
      await expect(page.getByText("9 presents in the sack")).toBeVisible();
      if (mode === "keyboard") await key("Enter");
      else await tap("One more go");
      await phase("aiming");
      await expect(page.locator(".score").first()).toContainText("10");
      await expect(page.locator(".score").last()).toContainText("$0");
      await pressGrab();
      await expect(button("Skip")).toBeVisible();
      if (mode === "keyboard") await key("Space");
      else await tap("Skip");
      await skip(40);
      await phase("unwrapping");
      expect(errors).toEqual([]);
    });
  });
}
