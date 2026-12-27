import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const room = (page: Page) => page.locator(".scream");
const ready = (page: Page) => button(page, "Ready up").click();

test("three friends play a complete keyboard match, reload and rematch", async ({ browser }) => {
  test.setTimeout(55_000);
  const pages = await Promise.all([
    browser.newPage(),
    browser.newPage({ viewport: { width: 375, height: 667 }, hasTouch: true }),
    browser.newPage(),
  ]);
  const [host, link, code] = pages;
  const errors: Error[] = [];
  for (const page of pages) page.on("pageerror", (e) => errors.push(e));
  try {
    await host.goto("/?view=flat");
    await host.getByRole("button", { name: /Scream-Off/ }).click();
    await button(host, "Create room").click();
    await expect(host).toHaveURL(/room=[A-Z2-9]{5}/);
    const invite = new URL(host.url()).searchParams.get("room")!;
    await link.goto(host.url());
    await ready(link);
    await code.goto("/?view=flat");
    await code.getByRole("button", { name: /Scream-Off/ }).click();
    await code.getByLabel("Room code").fill(invite.toLowerCase());
    await button(code, "Join").click();
    await ready(code);
    await ready(host);
    await button(host, "Start match").click();
    for (const [index, pilot] of pages.entries()) {
      const opponent = pages[(index + 1) % 3];
      await Promise.all(
        pages.map((page) =>
          expect(room(page)).toHaveAttribute("data-turn", String(index + 1), { timeout: 12_000 }),
        ),
      );
      await expect(room(pilot)).toHaveAttribute("data-role", "pilot");
      await expect(button(pilot, "Grab")).toBeEnabled();
      await expect(button(opponent, "Right")).toBeEnabled();
      await expect(button(opponent, "Grab")).toHaveCount(0);
      await opponent.keyboard.press("Space");
      await opponent.keyboard.down("ArrowRight");
      await expect(pilot.locator('[data-seat="' + ((index + 1) % 3) + '"] meter')).toHaveJSProperty(
        "value",
        1,
      );
      await opponent.keyboard.up("ArrowRight");
      if (index === 0) {
        await pilot.reload();
        await expect(room(pilot)).toHaveAttribute("data-role", "pilot");
        await expect(button(pilot, "Grab")).toBeEnabled();
        await expect(link.locator("canvas")).toHaveCount(0);
        const bounds = await button(link, "Back").boundingBox();
        expect(bounds!.y + bounds!.height).toBeLessThan(667);
      }
      await pilot.keyboard.down("KeyA");
      await expect(pilot.locator("meter").first()).toHaveJSProperty("value", 1);
      await pilot.keyboard.up("KeyA");
      await pilot.keyboard.press("Space");
      await expect(button(pilot, "Grab")).toBeDisabled();
    }
    await Promise.all(
      pages.map((page) => expect(page.getByText(/Final haul/)).toBeVisible({ timeout: 10_000 })),
    );
    const scores = await host.locator(".guest-list b").allTextContents();
    for (const page of pages)
      expect(await page.locator(".guest-list b").allTextContents()).toEqual(scores);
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

test("voice follows the pilot and a rejected word reaches its original controller", async ({
  browser,
}) => {
  const pages = [await browser.newPage(), await browser.newPage()];
  const [host, guest] = pages;
  try {
    // Synthetic controller signals only. No mic, recognition socket or paid token.
    await guest.route("**/src/voice/index.ts*", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `export function createVoiceController(handlers) {
        const report = document.documentElement.dataset;
        return {
          start: async () => handlers.onStatus("ready"),
          beginTurn({ followUpGrab }) {
            report.canGrab = String(followUpGrab);
            if (followUpGrab) return;
            const fire = handlers.onEvent;
            fire({kind:"hold", level:.7, yell:42});
            fire({kind:"word", word:"right", yell:42});
            fire({kind:"word", word:"left", yell:42});
            fire({kind:"end", yell:42});
          },
          rejectWord(yell, word) { report.rejected = String(yell === 42 && word === "left") },
          endTurn() { delete report.canGrab },
          stop: async () => {},
        };
      }`,
      }),
    );
    await host.goto("/?view=flat");
    await host.getByRole("button", { name: /Scream-Off/ }).click();
    await button(host, "Create room").click();
    await expect(host).toHaveURL(/room=[A-Z2-9]{5}/);
    await guest.goto(host.url());
    await button(guest, "Yell").click();
    await expect(button(guest, "Yell")).toHaveAttribute("aria-pressed", "true");
    await ready(guest);
    await ready(host);
    await button(host, "Start match").click();
    await expect(guest.locator("html")).toHaveAttribute("data-can-grab", "false");
    await expect(guest.locator("html")).toHaveAttribute("data-rejected", "true");
    await expect(button(host, "Grab")).toBeEnabled();
    const cabinet = await host.locator(".flat-machine").elementHandle();
    await host.keyboard.press("Space");
    await expect(guest.locator("html")).toHaveAttribute("data-can-grab", "true", {
      timeout: 12_000,
    });
    expect(await cabinet!.evaluate((node) => node.isConnected)).toBe(true);
    await button(guest, "Leave room").click();
    await button(host, "Leave room").click();
  } finally {
    await Promise.all(pages.map((page) => page.close()));
  }
});
