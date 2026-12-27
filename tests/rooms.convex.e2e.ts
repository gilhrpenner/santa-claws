import { emitVoice, stubVoice } from "./voiceFixture";
import { expect, test, type Page } from "@playwright/test";
import type { Round } from "../shared/sim";
import { callTo } from "./aim";

const target = 7;
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const race = (page: Page) => page.locator(".race");
const ready = (page: Page) => button(page, "Ready up").click();
const enter = (page: Page) => page.getByRole("button", { name: /Claw Rush/ }).click();
const boardOf = (page: Page) =>
  page.locator("[data-race-seat]").evaluateAll((list) =>
    list.map((el) => ["seat", "balls", "cents"].map((k) =>
      el.getAttribute(k === "seat" ? "data-race-seat" : "data-" + k))),
  );
const caught = (page: Page) =>
  page.locator("[data-race-seat]").evaluateAll((list) =>
    list.map((el) => Number(el.getAttribute("data-balls"))),
  );

/** The filling of the latest race this page was told about. Its opening spot follows from it. */
function watchRace(page: Page) {
  const seen: { pile?: number } = {};
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      const { type, modifications } = JSON.parse(String(payload));
      if (type !== "Transition") return;
      for (const { value } of modifications) if (value?.race) seen.pile = value.race.pile;
    }),
  );
  return (): Round => ({ seed: seen.pile!, pile: seen.pile, mode: "solo" });
}

test("three friends race for the same ball, reload, reveal together and rematch", async ({ browser }) => {
  test.setTimeout(110_000);
  const pages = await Promise.all([
    browser.newPage(),
    browser.newPage({ viewport: { width: 375, height: 667 }, hasTouch: true }),
    browser.newPage(),
  ]);
  const [host, link, code] = pages;
  await Promise.all(pages.map((page) => stubVoice(page)));
  const round = watchRace(host);
  const errors: Error[] = [];
  for (const page of pages) page.on("pageerror", (e) => errors.push(e));
  try {
    await host.goto("/?view=flat");
    await enter(host);
    await button(host, "Create room").click();
    await expect(host).toHaveURL(/room=[A-Z2-9]{5}/);
    const invite = new URL(host.url()).searchParams.get("room")!;
    await link.goto(host.url());
    await ready(link);
    await code.goto("/?view=flat");
    await enter(code);
    await code.getByLabel("Room code").fill(invite.toLowerCase());
    await button(code, "Join").click();
    await ready(code);
    await ready(host);
    await button(host, "Start match").click();

    // The introduction says the commands. Nobody may listen or grab until it is over.
    await Promise.all(pages.map((page) => expect(race(page)).toHaveAttribute("data-race-phase", "countdown")));
    for (const page of pages) {
      await expect(button(page, "Grab")).toBeDisabled();
      expect(await page.evaluate(() => "dispatchInput" in window)).toBe(false);
    }
    await Promise.all(
      pages.map((page) => expect(race(page)).toHaveAttribute("data-race-phase", "aiming", { timeout: 9000 })),
    );

    // Everybody has their own Santa over the same ball at the same moment. One of them gets it.
    const opening = round();
    const calls = callTo(target, opening) ?? callTo(6, opening) ?? callTo(8, opening);
    if (!calls) throw new Error("No shared target within a single voice command per axis.");
    await Promise.all(pages.map((page) => emitVoice(page, ...calls)));
    await host.waitForTimeout(1300);
    await expect(host.locator('[data-part="grinch"]')).toBeHidden();
    const lost = pages.map((page) =>
      page.getByText(/^(Somebody beat you to it!|Missed!)$/).waitFor({ timeout: 4000 }).then(() => 1, () => 0),
    );
    await Promise.all(pages.map((page) => page.keyboard.press("Space")));
    await expect.poll(async () => (await caught(host)).reduce((a, b) => a + b)).toBe(1);
    expect((await Promise.all(lost)).reduce<number>((a, b) => a + b, 0)).toBe(2);
    const early = await caught(host);
    for (const page of pages) await expect.poll(() => caught(page)).toEqual(early);
    const bounds = await link.locator(".controls").boundingBox();
    expect(bounds!.y + bounds!.height).toBeLessThan(667);
    // Prizes stay secret until the end.
    await expect(host.getByText(/\$\d/)).toHaveCount(0);

    await code.reload();
    await button(code, "Enable mic").click();
    await expect(race(code)).toHaveAttribute("data-race-phase", "aiming");
    expect(await caught(code)).toEqual(early);
    await expect(button(code, "Grab")).toBeEnabled();
    await expect(link.locator("canvas")).toHaveCount(0);

    await Promise.all(
      pages.map((page) => expect(page.locator(".race-board")).toBeVisible({ timeout: 32_000 })),
    );
    await expect(host.locator("[data-cents]")).toHaveCount(0);
    await Promise.all(
      pages.map((page) => expect(page.locator(".race-board [data-cents]")).toHaveCount(3, { timeout: 12_000 })),
    );
    const board = await boardOf(host);
    expect(board.map(([, balls]) => Number(balls))).toEqual(early);
    for (const page of pages) expect(await boardOf(page)).toEqual(board);
    const winner = early.indexOf(1);
    await expect(pages[winner].getByRole("heading", { name: "You win!" })).toBeVisible();
    await expect(pages[(winner + 1) % 3].getByRole("heading", { name: / wins!$/ })).toBeVisible();

    await button(host, "Rematch").click();
    await Promise.all(pages.map((page) => expect(button(page, "Ready up")).toBeVisible()));
    await button(host, "Leave room").click();
    await expect(link.getByText("Host", { exact: true })).toBeVisible();
    await button(link, "Leave room").click();
    await button(code, "Leave room").click();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(pages.map((page) => page.close()));
  }
});

test("the mic opens at the whistle and stays open from one grab to the next", async ({ browser }) => {
  test.setTimeout(45_000);
  const pages = [await browser.newPage(), await browser.newPage()];
  const [host, guest] = pages;
  try {
    await Promise.all(pages.map((page) => stubVoice(page)));
    await host.goto("/?view=flat");
    await enter(host);
    await button(host, "Create room").click();
    await expect(host).toHaveURL(/room=[A-Z2-9]{5}/);
    await guest.goto(host.url());
    await ready(guest);
    await ready(host);
    await button(host, "Start match").click();
    await emitVoice(guest, { kind: "hold", yell: 1, level: 0.7 });
    await expect(race(guest)).not.toHaveAttribute("data-race-phase", "countdown");
    const cabinet = await guest.locator(".flat-machine").elementHandle();
    const heard = await guest.evaluateHandle(() => Reflect.get(window, "dispatchInput"));
    const flying = expect(race(guest)).toHaveAttribute("data-race-phase", /plunging|grabbing|lifting/);
    await emitVoice(guest, { kind: "word", yell: 1, word: "grab" });
    await flying;
    // The other player's Santa is not held up.
    await expect(button(host, "Grab")).toBeEnabled();
    await expect(race(guest)).toHaveAttribute("data-race-phase", "aiming", { timeout: 4000 });
    expect(await heard.evaluate((fn) => fn === Reflect.get(window, "dispatchInput"))).toBe(true);
    expect(await cabinet!.evaluate((node) => node.isConnected)).toBe(true);
    await emitVoice(guest, { kind: "hold", yell: 2, level: 0.7 }, { kind: "word", yell: 2, word: "grab" });
    await expect(button(guest, "Grab")).toBeDisabled();
    await expect(button(guest, "Grab")).toBeEnabled({ timeout: 4000 });
    await button(guest, "Leave room").click();
    await button(host, "Leave room").click();
  } finally {
    await Promise.all(pages.map((page) => page.close()));
  }
});
