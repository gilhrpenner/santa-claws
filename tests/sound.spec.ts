import { expect, test, type Page } from "@playwright/test";

async function playing(page: Page) {
  return page.evaluate(async (url) => {
    const { sound } = (await import(url)) as typeof import("../src/sound/session");
    return sound.mixer?.active ?? 0;
  }, "/src/sound/session.ts");
}

test("all sample buttons play, release their nodes, and remember mute", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.goto("/?demo=sound&view=flat");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("Play music")).toBeVisible();
  expect(await playing(page)).toBe(0);
  const samples = page.locator(".sound-demo div button");
  expect(await samples.count()).toBe(22);
  for (const sample of await samples.all()) {
    await sample.click();
    await expect(page.getByRole("status")).toHaveText((await sample.textContent())!);
  }
  expect(await playing(page)).toBeGreaterThan(0);
  await expect.poll(() => playing(page)).toBe(0);
  await button("Play music").click();
  await expect.poll(() => playing(page)).toBe(1);
  await button("Mute game sound").click();
  expect(await playing(page)).toBe(0);
  await page.reload();
  await expect(button("Unmute game sound")).toBeVisible();
  await expect(button("Play music")).toBeDisabled();
  await button("Unmute game sound").click();
  await button("Play music").click();
  await button("Pause music").click();
  await expect.poll(() => playing(page)).toBe(0);
  expect(errors).toEqual([]);
});

test("gesture unlock, hide, restore and mute affect only game output", async ({ page }) => {
  await page.addInitScript(() => {
    const contexts: AudioContext[] = [];
    Object.defineProperty(window, "AudioContext", {
      value: class extends AudioContext {
        constructor() {
          super();
          contexts.push(this);
        }
      },
    });
    Object.defineProperty(window, "testContexts", { value: contexts });
  });
  const states = () =>
    page.evaluate(() =>
      (Reflect.get(window, "testContexts") as AudioContext[]).map((c) => c.state),
    );
  await page.goto("/?view=flat");
  await expect(page.getByRole("button", { name: "Play without mic" })).toBeFocused();
  expect(await states()).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(() => playing(page)).toBe(1);
  await expect.poll(states).toEqual(["running"]);
  // Stand-in for a completely independent, already-open voice context.
  await page.evaluate(async () => {
    const mic = new AudioContext();
    await mic.resume();
    window.dispatchEvent(new Event("pagehide"));
  });
  await expect.poll(states).toEqual(["suspended", "running"]);
  expect(await playing(page)).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect.poll(states).toEqual(["running", "running"]);
  await expect.poll(() => playing(page)).toBe(1);
  // Model Safari declining automatic resume after a phone interruption.
  await page.evaluate(async () => {
    const [output] = Reflect.get(window, "testContexts") as AudioContext[];
    output.resume = () => Promise.reject(new DOMException("", "NotAllowedError"));
    await output.suspend();
  });
  await expect.poll(() => playing(page)).toBe(0);
  await page.evaluate(() => {
    const [output] = Reflect.get(window, "testContexts") as AudioContext[];
    Reflect.deleteProperty(output, "resume");
  });
  await page.keyboard.press("Shift");
  await expect.poll(states).toEqual(["running", "running"]);
  await expect.poll(() => playing(page)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Mute game sound" }).click();
  await expect.poll(states).toEqual(["closed", "running"]);
  await page.getByRole("button", { name: "Back to start" }).click();
  await expect(page.getByRole("button", { name: "Unmute game sound" })).toBeVisible();
});

test("real Web Audio renders with headroom, no DC and no false guarded yells", async ({ page }) => {
  await page.goto("/?demo=sound&view=flat");
  const report = await page.evaluate(async (url) => {
    const { render } = (await import(url)) as typeof import("./soundRender");
    return render();
  }, "/tests/soundRender.ts");
  expect(report.music.rms).toBeGreaterThan(0.005);
  expect(report.music.rms).toBeLessThan(report.mix.rms);
  expect(report.mix.rms).toBeLessThan(0.08);
  expect(report.mix.peak).toBeLessThan(0.75);
  expect(Math.abs(report.mix.dc)).toBeLessThan(0.00001);
  expect(report.tails.peak).toBe(0);
  expect(report.unguarded.starts).toBeGreaterThan(0);
  expect(report.guarded.starts).toBe(0);
  expect(report.guarded.max).toBeLessThan(-56.5);
});

test("re-arming the mic disconnects pending effects and all music immediately", async ({
  page,
}) => {
  await page.goto("/?demo=sound&view=flat");
  const result = await page.evaluate(async (url) => {
    const { Mixer, quietGain } = (await import(url)) as typeof import("../src/sound/mixer");
    const ctx = new OfflineAudioContext(1, 48000, 48000);
    const mixer = new Mixer(ctx);
    mixer.update(1, ["plunge"], { motor: 0.7, charge: 0.65 });
    const full = mixer.active;
    mixer.update(quietGain, ["grab"], { motor: 0.1 });
    const payoff = mixer.active;
    mixer.update(0, ["push", "tick"], { charge: 1 });
    const rendered = await ctx.startRendering();
    const silent = rendered.getChannelData(0).every((x) => x === 0);
    return { full, payoff, active: mixer.active, silent };
  }, "/src/sound/mixer.ts");
  expect(result).toEqual({ full: 4, payoff: 1, active: 0, silent: true });
});

test("grab and slip give one short tap each unless reduced motion is on", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    Math.random = () => 0.99; // A centred prize slips.
    const taps: number[] = [];
    Object.defineProperty(navigator, "vibrate", {
      value: (ms: number) => taps.push(ms),
    });
    Object.defineProperty(window, "testTaps", { value: taps });
  });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play without mic" }).click();
  const taps = () => page.evaluate(() => Reflect.get(window, "testTaps"));
  const arcade = page.locator(".arcade");
  const grab = async () => {
    await expect(arcade).toHaveAttribute("data-phase", "aiming");
    await page.getByRole("button", { name: "Grab", exact: true }).click();
    await expect(arcade).toHaveAttribute("data-phase", "slipped");
  };
  await grab();
  await expect.poll(taps).toEqual([22, 13]);
  await expect(page.getByRole("button", { name: "Mute game sound" })).toBeInViewport({ ratio: 1 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await grab();
  await expect(arcade).toHaveAttribute("data-phase", "aiming");
  expect(await taps()).toEqual([22, 13]);
});
