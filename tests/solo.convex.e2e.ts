import { emitVoice, stubVoice } from "./voiceFixture";
import { expect, test, type Page } from "@playwright/test";

import type { Round } from "../shared/sim";
import { callTo } from "./aim";

const box = (page: Page, slot: number) => page.locator(`[data-part="box${slot}"]`);
const canes = (page: Page) => page.locator(".score").first();
const haul = (page: Page) => page.locator(".score").last();
const play = async (page: Page) => {
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
};

/** Every turn the server starts for this page. Each starts Santa somewhere else. */
function watchTurns(page: Page) {
  const turns: Round[] = [];
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      const { type, success, result } = JSON.parse(String(payload));
      if (type === "MutationResponse" && success && result?.seed !== undefined && result.phase === "aiming")
        turns.push({ seed: result.seed, pile: result.pile });
    }),
  );
  return turns;
}

function meet(rounds: Round[]) {
  for (const target of [7, 8, 6, 2, 10]) {
    try {
      return { target, calls: rounds.map((round) => callTo(target, round)) };
    } catch {
      // One of them cannot settle over this present. Try the next.
    }
  }
  throw new Error("No present in reach of both");
}

test("both windows see the catch and refill, the late pilot gets a refund", async ({ browser }) => {
  // Distinct contexts with the same live pile.
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  const [a, b] = pages;
  try {
    const rounds = await Promise.all(
      pages.map(async (page) => {
        const turns = watchTurns(page);
        await stubVoice(page);
        await page.goto("/?view=flat");
        await play(page);
        await expect(canes(page)).toContainText("9");
        return turns.at(-1)!;
      }),
    );
    // Steer both to one present, from wherever each of them starts.
    const { target, calls } = meet(rounds);
    await Promise.all(
      pages.map(async (page, i) => {
        await expect(box(page, target)).toBeVisible();
        await emitVoice(page, ...calls[i]!);
        await page.waitForTimeout(1250); // Let the swing settle.
      }),
    );
    await Promise.all(pages.map((page) => page.keyboard.press("Space")));
    await Promise.all(
      pages.map((page) => expect(page.locator(".arcade")).toHaveAttribute("data-phase", /snatched|lifting/)),
    );
    const loser =
      (await a.locator(".arcade").getAttribute("data-phase")) === "snatched"
        ? a
        : (await b.locator(".arcade").getAttribute("data-phase")) === "snatched"
          ? b
          : null;
    if (!loser) throw new Error("One of two simultaneous centre grabs must win the capsule");
    const winner = loser === a ? b : a;
    await expect(loser.getByRole("status")).toContainText("Snatched! Cane refunded");
    await expect(canes(loser)).toContainText("10");
    await Promise.all(
      pages.map(async (page) => {
        await expect(box(page, target)).toBeHidden();
        await expect(page.locator(".ticker")).toContainText(" got ");
      }),
    );
    await expect(winner.getByRole("button", { name: "Keep it" })).toBeVisible({
      timeout: 12_000,
    });
    await Promise.all(pages.map((page) => expect(box(page, target)).toBeVisible()));
    await winner.reload();
    await winner.getByRole("button", { name: "Enable mic" }).click();
    await winner.getByRole("button", { name: "Keep it" }).click();
    await expect(canes(winner)).toContainText("8");
    const score = (await haul(winner).textContent())!;
    expect(score).not.toContain("$0");
    await expect(winner.getByLabel("Time left")).toHaveText("18s");
    await winner.reload();
    await winner.getByRole("button", { name: "Enable mic" }).click();
    await expect(winner.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
    await expect(haul(winner)).toHaveText(score);
    await expect(canes(winner)).toContainText("8");
    await expect(winner.getByLabel("Time left")).toHaveText(/1[5678]s/);
    await winner.getByRole("button", { name: "Back to start" }).click();
    await winner.getByRole("button", { name: "Top hauls" }).click();
    await expect(winner.getByRole("dialog")).toContainText("Recent grabs");
  } finally {
    await Promise.all(pages.map((page) => page.close()));
  }
});

test("no recognition token leaves the offline machine behind the mic gate", async ({ page }) => {
  await page.routeWebSocket(/\/api\/[^/]+\/sync$/, () => {});
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: async () => {
          throw new DOMException("", "NotAllowedError");
        },
      },
    });
  });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.getByRole("button", { name: "Retry mic" })).toBeVisible();
  await expect(page.locator(".arcade")).toHaveCount(0);
});
