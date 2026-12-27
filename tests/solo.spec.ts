import { test, expect } from "@playwright/test";

for (const mode of ["keyboard", "touch"] as const) {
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
      const grab = async () => {
        if (mode === "keyboard") await key("Space");
        else await tap("Grab");
        await skip(40);
        await phase("plunging");
        await skip(500);
        await phase("lifting");
        await skip(500);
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
        // Allow restocking. A short charge lands on the neighbouring box.
        if (turn === 0 && mode === "keyboard") {
          await page.keyboard.down("ArrowRight");
          await skip(150);
          await page.keyboard.up("ArrowRight");
          await skip(1200);
          await skip(40);
          await expect(page.locator(".meters b")).not.toHaveText("90%");
        } else await skip(1500);
        await grab();
        await phase("unwrapping");
        await skip(800);
        await phase("deciding");
        await expect(button("Keep it")).toBeFocused();
        if (turn === 0 || turn === 9) {
          if (mode === "keyboard") {
            await key("ArrowRight");
            await key("Enter");
          } else await tap("Feed the claw");
          await phase("risking");
          if (turn === 9) await skip(1000);
          await grab();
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
      expect(errors).toEqual([]);
    });
  });
}
