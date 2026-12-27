import { expect, test, type Page } from "@playwright/test";
import { PHASE_MS, UPGRADE_MS } from "../shared/timing";
import { stubVoice } from "./voiceFixture";

/**
 * A scripted connection instead of a backend: every grab catches a $95 card and every try wins or
 * loses as told. The jackpot moves the moment a try is settled, as the real one does.
 */
async function connect(page: Page, win: boolean) {
  await page.route("**/src/main.tsx*", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/const url = [^;]+;/, 'const url = "http://127.0.0.1:9";');
    await route.fulfill({ response, body });
  });
  await page.route("**/src/game/convex.ts*", (route) => route.fulfill({
    contentType: "text/javascript",
    body: `
      const card = (name, cents) => ({ name: "Sample · " + name, cents, shape: "box", color: "#359fc0" });
      const old = { nickname: "Snowy Elf 12", name: "Sample · Bottled aurora", cents: 145000, pot: 230000, mine: false };
      let state = { sample: true, pot: 124500, bonus: 0,
        progress: { cards: 2, cents: 18000, rares: 0, upgrades: 0 }, rares: [old] };
      const listeners = new Set();
      const live = { sample: true, active: 3, grabs: [], filled: Array(13).fill(true) };
      let turns = 0;
      const connection = {
        key: "", ready: Promise.resolve("Merry Fox 20"),
        client: {
          watchQuery: () => ({
            localQueryResult: () => state,
            onUpdate(f) { listeners.add(f); return () => listeners.delete(f); },
          }),
          mutation: async () => { throw new Error("offline") },
          action: async () => { throw new Error("offline") },
          query: async () => { throw new Error("offline") },
        },
        service: {
          startTurn: async (pile) => ({ id: String(++turns), seed: 0, pile, restockMs: Array(13).fill(0) }),
          finishSolo: async () => ({ status: "caught", prize: card("Blizzard boots", 9500), offer: { min: 55000, max: 145000 } }),
          keep: async () => {},
          startRisk: async () => 0,
          async finishRisk() {
            const prize = card("Pocket North Pole", 87500);
            state = ${win}
              ? { ...state, pot: 10000, bonus: state.bonus + state.pot,
                  progress: { cards: 3, cents: 105500, rares: 1, upgrades: 1 },
                  rares: [{ nickname: "Merry Fox 20", name: prize.name, cents: 87500, pot: state.pot, mine: true }, old] }
              : { ...state, pot: state.pot + 9500 };
            for (const f of listeners) f();
            return ${win} ? prize : null;
          },
        },
      };
      export const connect = () => connection;
      export const usePile = (c) => ({ nickname: "", live: c ? live : null });
    `,
  }));
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  await stubVoice(page);
}

const phase = (page: Page, name: string) =>
  expect(page.locator(".arcade")).toHaveAttribute("data-phase", name);

/** Plays up to the moment the try is settled on the server. */
async function toTheTry(page: Page) {
  await page.clock.install({ time: new Date("2026-12-26T12:00:00Z") });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  await phase(page, "aiming");
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 300));
  await expect(page.locator(".pot-sign")).toHaveText("Global jackpot $1,245");
  await page.keyboard.press("Space");
  await page.clock.runFor(40);
  for (const step of ["plunging", "grabbing", "lifting", "carrying", "dropping", "unwrapping"] as const) {
    await phase(page, step);
    await page.clock.runFor(PHASE_MS[step] + 40);
  }
  await phase(page, "deciding");
  // The pot is offered on top of the cards, not mixed into their price.
  await expect(page.locator(".reward")).toContainText("8s to win $550–$1,450Plus the $1,245 global jackpot");
}

/** The box slides past the middle, so wait there and grab. */
async function take(page: Page, at: number) {
  await page.getByRole("button", { name: "Try for jackpot" }).click();
  await phase(page, "risking");
  await page.clock.runFor(at);
  await page.keyboard.press("Space");
  await page.clock.runFor(40);
  await phase(page, "plunging");
}

test("a lost card feeds the pot, but not before Santa has let it go", async ({ page }) => {
  await connect(page, false);
  await toTheTry(page);
  await take(page, 700);
  for (let waited = 0; waited < 12_000; waited += 100) {
    if ((await page.locator(".arcade").getAttribute("data-phase")) === "coal") break;
    if (/plunging|grabbing|lifting|carrying/.test((await page.locator(".arcade").getAttribute("data-phase"))!))
      await expect(page.locator(".pot-sign")).toHaveText("Global jackpot $1,245");
    await page.clock.runFor(100);
  }
  await expect(page.getByRole("status")).toHaveText("Jackpot missed!");
  await expect(page.locator(".pot-sign")).toHaveText("Global jackpot $1,340");
});

for (const viewport of [
  { width: 375, height: 667 },
  { width: 667, height: 375 },
  { width: 1200, height: 800 },
]) {
  test.describe(viewport.width + "px", () => {
    test.use({ viewport });

    test("a won pot stays secret until the card opens, then shows as a separate bonus", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await connect(page, true);
      await toTheTry(page);
      await take(page, 700);
      for (const step of ["plunging", "grabbing", "lifting", "carrying", "dropping"] as const) {
        await phase(page, step);
        await expect(page.locator(".pot-sign")).toHaveText("Global jackpot $1,245");
        await page.clock.runFor(PHASE_MS[step] + 40);
      }
      await phase(page, "unwrapping");
      await expect(page.locator(".pot-won")).toHaveCount(0);
      await page.clock.runFor(UPGRADE_MS - 300);
      await expect(page.getByRole("status")).toContainText("Pocket North Pole · $875");
      await expect(page.locator(".pot-won")).toHaveText("You won the global jackpot! Bonus +$1,245");
      await expect(page.locator(".pot-sign")).toHaveText(/Global jackpot \$100\s*Your bonus \$1,245/);
      const notice = (await page.locator(".notice").boundingBox())!;
      expect(notice.x).toBeGreaterThanOrEqual(0);
      expect(notice.x + notice.width).toBeLessThanOrEqual(viewport.width);
      await page.clock.runFor(800);
      await expect(page.locator(".score").last()).toHaveText("Haul$875");
      expect(errors).toEqual([]);
    });

    test("the start screen opens the jackpot, today’s challenges and the rare wins", async ({ page }) => {
      await page.clock.install({ time: new Date("2026-12-26T12:00:00Z") });
      await connect(page, true);
      await page.goto("/?view=flat");
      const open = page.getByRole("button", { name: /Global jackpot/ });
      await expect(open).toContainText("$1,245");
      await expect(open).toContainText("0/3");
      await expect(page.getByRole("button", { name: "Top hauls" })).toBeInViewport({ ratio: 1 });
      // By keyboard: Safari never focuses a button that was clicked.
      await open.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Global jackpot" });
      await expect(dialog.getByRole("progressbar")).toHaveCount(3);
      await expect(dialog.locator(".rares")).toContainText("Snowy Elf 12 Bottled aurora");
      await expect(dialog.locator(".rares")).toContainText("+ $2,300 jackpot");
      expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight),
      ).toBe(true);
      for (const key of ["Escape", "Enter"]) {
        await page.keyboard.press(key); // Enter presses ×, which has the focus.
        await expect(page.locator(".jackpot-dialog")).toHaveCount(0); // Gone, not just hidden.
        await expect(open).toBeFocused();
        await open.press("Enter");
        await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
      }
    });
  });
}

test("practice has no global jackpot", async ({ page }) => {
  await stubVoice(page);
  await page.goto("/?view=flat");
  await expect(page.locator(".jackpot-open")).toHaveCount(0);
  await page.getByRole("button", { name: "Play solo" }).click();
  await phase(page, "aiming");
  await expect(page.locator(".pot-sign")).toHaveCount(0);
});
