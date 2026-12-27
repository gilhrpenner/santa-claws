import { emitVoice, stubVoice } from "./voiceFixture";
import { expect, test } from "@playwright/test";
import { spoken } from "../src/voice/words";

test("voice drill requires a mic and scores ten grabs", async ({ page }) => {
  await page.clock.install();
  await stubVoice(page);
  await page.goto("/?demo=yell");
  const start = page.getByRole("button", { name: /Targets/ });
  await expect(start).toBeDisabled();
  await page.getByRole("button", { name: "Enable mic" }).click();
  await expect(start).toBeEnabled();
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 100));
  await start.click();
  const skip = (ms: number) => page.clock.fastForward(ms);
  for (let i = 1; i <= 10; i++) {
    await expect(page.locator(".scoreboard small")).toHaveText("Targets · " + i + "/10");
    const prompt = await page.locator(".scoreboard").innerText();
    // Deliberately miss the first one.
    if (i !== 1 && !prompt.includes("centre")) {
      const word = (["left", "right", "forward", "back"] as const).find((d) => prompt.includes(spoken[d]))!;
      await emitVoice(page, { kind: "hold", level: word === "forward" || word === "back" ? 0.67 : 0.6, yell: i * 2 });
      await skip(word === "forward" || word === "back" ? 300 : 250);
      for (let pulse = 0; pulse < (word === "forward" || word === "back" ? 3 : 2); pulse++)
        await emitVoice(page, { kind: "word", word, yell: i * 2, pulse });
      await emitVoice(page, { kind: "end", yell: i * 2 });
      await skip(1150);
    }
    await emitVoice(page, { kind: "hold", level: 1, yell: i * 2 + 1 },
      { kind: "word", word: "grab", yell: i * 2 + 1 }, { kind: "end", yell: i * 2 + 1 });
    await skip(50);
    await expect(page.locator(".scoreboard")).toContainText(i === 1 ? "Miss" : "Hit!");
    await skip(850);
  }
  const row = page.getByRole("row").filter({ hasText: "Targets" });
  await expect(row.locator("td").nth(1)).toHaveText("90% (9/10)");
  await expect(page.getByRole("button", { name: "Copy scores" })).toBeVisible();
});
