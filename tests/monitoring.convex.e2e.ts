import { expect, test, type Page } from "@playwright/test";
import { capture, hide, metrics } from "./telemetryFixture";
import { emitVoice, stubVoice } from "./voiceFixture";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("everybody in a race reports their own voice and only their own grabs", async ({ browser }) => {
  const [host, guest] = await Promise.all([browser.newPage(), browser.newPage()]);
  try {
    await Promise.all([host, guest].map((page) => stubVoice(page)));
    const [fromHost, fromGuest] = await Promise.all([capture(host), capture(guest)]);
    await host.goto("/?view=flat");
    await host.getByRole("button", { name: /Claw Rush/ }).click();
    await button(host, "Create room").click();
    await expect(host).toHaveURL(/room=[A-Z2-9]{5}/);
    const code = new URL(host.url()).searchParams.get("room")!;
    await guest.goto(host.url());
    await button(guest, "Ready up").click();
    await button(host, "Ready up").click();
    await button(host, "Start match").click();
    await expect(button(host, "Grab")).toBeEnabled({ timeout: 10_000 });
    for (const page of [host, guest]) {
      await emitVoice(page, { kind: "hold", yell: 1, level: 1 }, { kind: "word", yell: 1, word: "left" },
        { kind: "end", yell: 1 });
    }
    await host.keyboard.press("Space");
    // The grab has settled once the next attempt starts.
    await expect(button(host, "Grab")).toBeDisabled();
    await expect(button(host, "Grab")).toBeEnabled({ timeout: 5000 });
    await Promise.all([hide(host), hide(guest)]);

    const sent = (bodies: string[]) => metrics(bodies)
      .filter(({ name }) => !name.startsWith("render."))
      .map(({ name, labels }) => ({ name, ...labels }));
    const voice = [
      { name: "voice.microphone", mode: "room", result: "ready", stage: "live" },
      { name: "voice.recognition_latency", mode: "room" },
    ];
    await expect.poll(() => sent(fromGuest)).toEqual(voice);
    await expect.poll(() => sent(fromHost)).toEqual([...voice, {
      name: "game.grab", mode: "room", round: "regular",
      result: expect.stringMatching(/^(caught|slipped|miss|snatched)$/),
    }]);
    expect([...fromHost, ...fromGuest].join()).not.toContain(code);
    await button(guest, "Leave room").click();
    await button(host, "Leave room").click();
  } finally {
    await Promise.all([host.close(), guest.close()]);
  }
});
