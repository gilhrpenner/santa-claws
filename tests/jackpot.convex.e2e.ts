import { expect, test } from "@playwright/test";
import { stubVoice } from "./voiceFixture";

test("a guest sees the live jackpot, today’s challenges and the sign over the machine", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.name));
  await stubVoice(page);
  await page.goto("/?view=flat");
  const open = page.getByRole("button", { name: /Global jackpot/ });
  await expect(open).toContainText(/\$\d/);
  await expect(open).toContainText("0/3");
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Global jackpot" });
  await expect(dialog.getByRole("progressbar")).toHaveCount(3);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
  await expect(page.locator(".pot-sign")).toHaveText(/^Global jackpot \$\d/);
  expect(errors).toEqual([]);
});
