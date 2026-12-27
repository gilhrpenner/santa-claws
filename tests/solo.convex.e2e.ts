import { expect, test, type Page } from "@playwright/test";

import { firstTarget } from "./soloFixture";

const box = (page: Page) => page.locator('[data-part="box' + firstTarget + '"]');
const canes = (page: Page) => page.locator(".score").first();
const haul = (page: Page) => page.locator(".score").last();
const play = async (page: Page) => {
  await expect(page.locator("footer")).toContainText("Sample prizes");
  await page.getByRole("button", { name: "Play without mic" }).click();
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
};

test("both windows see the catch and refill, the late pilot gets a refund", async ({ browser }) => {
  // Distinct contexts, real server rolls. If both pilots slip, try the next pair of canes.
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  const [a, b] = pages;
  try {
    await Promise.all(
      pages.map(async (page) => {
        await page.goto("/?view=flat");
        await play(page);
        await expect(canes(page)).toContainText("9");
        await expect(box(page)).toBeVisible();
      }),
    );
    for (let attempt = 0; attempt < 8; attempt++) {
      await Promise.all(pages.map((page) => page.keyboard.press("Space")));
      await Promise.all(
        pages.map((page) =>
          expect(page.locator(".arcade")).toHaveAttribute("data-phase", /snatched|lifting/),
        ),
      );
      const loser =
        (await a.locator(".arcade").getAttribute("data-phase")) === "snatched"
          ? a
          : (await b.locator(".arcade").getAttribute("data-phase")) === "snatched"
            ? b
            : null;
      if (!loser) {
        // Either both slipped, or a slip happened before the other player's catch.
        await Promise.all(
          pages.map(async (page) => {
            await expect(page.locator(".arcade")).toHaveAttribute("data-phase", /deciding|aiming/);
            const keep = page.getByRole("button", { name: "Keep it" });
            if (await keep.isVisible()) await keep.click();
            await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
            await expect(box(page)).toBeVisible();
          }),
        );
        continue;
      }
      const winner = loser === a ? b : a;
      await expect(loser.getByRole("status")).toContainText("Snatched! Cane refunded");
      await expect(canes(loser)).toContainText(String(10 - attempt));
      await Promise.all(
        pages.map(async (page) => {
          await expect(box(page)).toBeHidden();
          await expect(page.locator(".ticker")).toContainText(" got ");
        }),
      );
      await expect(winner.getByRole("button", { name: "Keep it" })).toBeVisible();
      await Promise.all(pages.map((page) => expect(box(page)).toBeVisible()));
      await winner.reload();
      await winner.getByRole("button", { name: "Keep it" }).click();
      await expect(canes(winner)).toContainText(String(8 - attempt));
      const score = (await haul(winner).textContent())!;
      expect(score).not.toContain("$0");
      await expect(winner.getByLabel("Time left")).toHaveText("18s");
      await winner.reload();
      await expect(winner.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
      await expect(haul(winner)).toHaveText(score);
      await expect(canes(winner)).toContainText(String(8 - attempt));
      await expect(winner.getByLabel("Time left")).toHaveText(/1[5678]s/);
      await winner.getByRole("button", { name: "Back to start" }).click();
      await winner.getByRole("button", { name: "Top hauls" }).click();
      await expect(winner.getByRole("dialog")).toContainText("Recent grabs");
      return;
    }
    throw new Error("No catch in eight pairs of centre drops");
  } finally {
    await Promise.all(pages.map((page) => page.close()));
  }
});

test("a stalled local connection starts a labelled practice run", async ({ page }) => {
  await page.routeWebSocket(/\/api\/[^/]+\/sync$/, () => {});
  await page.goto("/?view=flat");
  await expect(page.locator("footer")).toHaveText("Practice machine");
  await page.getByRole("button", { name: "Play without mic" }).click();
  await expect(page.locator(".ticker")).toHaveText("Practice machine");
  await expect(page.getByRole("button", { name: "Grab" })).toBeVisible();
});
