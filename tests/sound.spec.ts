import { emitVoice, stubVoice } from "./voiceFixture";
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
  expect(await samples.count()).toBe(32);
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
  // Isolate resume from new impacts caused by balls still raining into the cabinet.
  await page.emulateMedia({ reducedMotion: "reduce" });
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
  await stubVoice(page);
  await page.goto("/?view=flat");
  await expect(page.getByRole("button", { name: "Play solo" })).toBeFocused();
  // A fresh tab may need a gesture before the menu tune can play.
  await page.keyboard.press("Shift");
  await expect.poll(() => playing(page)).toBe(1);
  await page.keyboard.press("Enter");
  await expect.poll(() => playing(page)).toBe(0);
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
  await expect.poll(() => playing(page)).toBe(0);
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
  await expect.poll(() => playing(page)).toBe(0);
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
  // A burst of every loud thing at once meets the limiter, not the ceiling.
  expect(report.crash.peak).toBeLessThan(0.95);
  expect(report.tails.peak).toBe(0);
  // The model is strict enough to catch a game that is too loud or not guarded.
  expect(report.unguarded).toBeGreaterThan(0);
  expect(report.unguardedSoft).toBeGreaterThan(0);
  expect(report.solo).toBe(0);
  expect(report.room).toBe(0);
  // Nine words in nine seconds of the busiest play, for an average, a soft and a strong voice.
  for (const words of [...report.heard, ...report.heardRoom]) expect(words).toBeGreaterThanOrEqual(8);
});

test("re-arming the mic disconnects pending effects and all music immediately", async ({
  page,
}) => {
  await page.goto("/?demo=sound&view=flat");
  const result = await page.evaluate(async (url) => {
    const { Mixer, quietGain } = (await import(url)) as typeof import("../src/sound/mixer");
    const ctx = new OfflineAudioContext(1, 48000, 48000);
    const mixer = new Mixer(ctx);
    const strike = { cue: "glass", power: 1, side: 1 } as const;
    mixer.update(1, { cues: ["plunge"], motion: { motor: 0.7, charge: 0.65 }, strikes: [strike], music: true });
    const full = mixer.active;
    mixer.update(quietGain, { cues: ["grab"] });
    const payoff = mixer.active;
    mixer.update(0, { cues: ["push", "tick"], motion: { charge: 1 }, strikes: [strike] });
    const rendered = await ctx.startRendering();
    const silent = rendered.getChannelData(0).every((x) => x === 0);
    return { full, payoff, active: mixer.active, silent };
  }, "/src/sound/mixer.ts");
  expect(result).toEqual({ full: 5, payoff: 1, active: 0, silent: true });
});

test("grab and slip give one short tap each unless reduced motion is on", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    // The same filling every time, for a grab that is known to slip.
    Math.random = () => 0;
    const taps: number[] = [];
    Object.defineProperty(navigator, "vibrate", {
      value: (ms: number) => taps.push(ms),
    });
    Object.defineProperty(window, "testTaps", { value: taps });
  });
  await stubVoice(page);
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  const taps = () => page.evaluate(() => Reflect.get(window, "testTaps"));
  const arcade = page.locator(".arcade");
  await expect(arcade).toHaveAttribute("data-phase", "aiming");
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 90));
  const grab = async () => {
    await page.clock.runFor(40);
    await emitVoice(page, {kind: "hold", yell: 1, level: 0.15});
    await page.clock.fastForward(408);
    await emitVoice(page, {kind: "word", yell: 1, word: "right"});
    await emitVoice(page, {kind: "end", yell: 1});
    await page.clock.fastForward(1250);
    await page.keyboard.press("Space");
    await page.clock.runFor(2000);
    await expect(arcade).toHaveAttribute("data-phase", "slipped");
  };
  await grab();
  await expect.poll(taps).toEqual([22, 13]);
  await expect(page.getByRole("button", { name: "Mute game sound" })).toBeInViewport({ ratio: 1 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.runFor(1600);
  await grab();
  await page.clock.runFor(1600);
  await expect(arcade).toHaveAttribute("data-phase", "aiming");
  expect(await taps()).toEqual([22, 13]);
});
