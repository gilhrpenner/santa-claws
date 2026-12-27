import { expect, test } from "@playwright/test";

test("keyboard drill scores ten actual grabs and leaves voice results blank", async ({ page }) => {
  await page.clock.install();
  await page.goto("/?demo=yell");
  const start = page.getByRole("button", { name: /Targets/ });
  await expect(start).toBeVisible();
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 100));
  await start.click();
  const skip = (ms: number) => page.clock.fastForward(ms);
  for (let i = 1; i <= 10; i++) {
    await expect(page.locator(".scoreboard small")).toHaveText("Targets · " + i + "/10");
    const prompt = await page.locator(".scoreboard").innerText();
    // Deliberately miss the first one. Use WASD to aim the rest.
    if (i !== 1 && !prompt.includes("centre")) {
      const key = prompt.includes("left")
        ? "a"
        : prompt.includes("right")
          ? "d"
          : prompt.includes("forward")
            ? "w"
            : "s";
      await page.keyboard.down(key);
      await skip(key === "w" || key === "s" ? 300 : 250);
      await page.keyboard.up(key);
      await skip(1150);
    }
    await page.keyboard.press("Space");
    await skip(50);
    await expect(page.locator(".scoreboard")).toContainText(i === 1 ? "Miss" : "Hit!");
    await skip(850);
  }
  const row = page.getByRole("row").filter({ hasText: "Targets" });
  await expect(row.locator("td").nth(1)).toHaveText("—");
  await expect(row.locator("td").nth(2)).toHaveText("90% (9/10)");
  await expect(page.getByRole("button", { name: "Copy scores" })).toBeVisible();
});
