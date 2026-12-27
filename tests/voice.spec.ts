import { expect, test, type Page } from "@playwright/test";

// Exercise the actual AudioWorklet. No system mic, saved media, real token,
// transcript logging, trace or external socket is involved.
async function fakeMic(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: async () => {
        const audio = new AudioContext();
        const output = audio.createMediaStreamDestination();
        const gain = audio.createGain();
        gain.gain.value = 0;
        const wave = audio.createOscillator();
        wave.frequency.value = 300;
        wave.connect(gain).connect(output);
        wave.start();
        addEventListener("test-tone", event => { gain.gain.value = (event as CustomEvent).detail; });
        await audio.resume();
        return output.stream;
      } },
    });
  });
}

async function tone(page: Page, level: number) {
  await page.evaluate(detail => dispatchEvent(new CustomEvent("test-tone", { detail })), level);
}

test("voice demo streams only during a yell and recognises a scripted follow-up", async ({ page }) => {
  await fakeMic(page);
  await page.route("**/src/voice/token.ts*", route => route.fulfill({
    contentType: "text/javascript",
    body: 'export const voiceToken = () => async () => ({ ok: true, token: "fixture" });',
  }));
  let silence = 0, sound = 0, endpoints = 0, terminated = false;
  await page.routeWebSocket(/^wss:\/\/streaming\.assemblyai\.com\//, socket => {
    const sampleRate = Number(new URL(socket.url()).searchParams.get("sample_rate"));
    socket.onMessage(data => {
      if (typeof data !== "string") {
        if (data.length !== sampleRate / 10) return;
        if (data.some(byte => byte !== 0)) sound++;
        else silence++;
        return;
      }
      const { type } = JSON.parse(data);
      if (type === "Terminate") {
        terminated = true;
        void socket.close();
      }
      if (type === "ForceEndpoint") {
        const turn_order = endpoints++;
        socket.send(JSON.stringify({
          type: "Turn", turn_order, end_of_turn: true, transcript: turn_order === 0 ? "left" : "grab",
        }));
      }
    });
    socket.send(JSON.stringify({
      type: "Begin", configuration: { model: "assemblyai-stt-3-7-realtime-agent", mode: "manual" },
      expires_at: Math.floor(Date.now() / 1000) + 600,
    }));
  });

  await page.goto("/?demo=voice&view=flat");
  await expect(page.getByLabel("Keep local clips")).not.toBeChecked();
  await page.getByRole("button", { name: "Connect AssemblyAI" }).click();
  await expect(page.getByRole("status")).toHaveText("calibrating");
  await tone(page, 0.1);
  await expect.poll(() => silence).toBeGreaterThan(5);
  expect(sound).toBe(0);
  await tone(page, 0);
  await page.getByRole("button", { name: "Skip setup" }).click();
  await tone(page, 0.5);
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "5");
  await expect(page.getByText(/Queue · yell/)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "left" })).toContainText("ms");
  expect(sound).toBeGreaterThan(0);
  await tone(page, 0);
  await expect(page.getByRole("listitem").filter({ hasText: "grab" })).toContainText("ms");
  await expect(page.getByText("Queue · empty")).toBeVisible();
  expect(endpoints).toBe(2);
  await page.getByRole("button", { name: "End test" }).click();
  await page.getByRole("button", { name: "Stop mic" }).click();
  await expect.poll(() => terminated).toBe(true);
  await expect(page.getByRole("status")).toHaveText("idle");
});

test("local calibration and optional recording need no connection", async ({ page }) => {
  await fakeMic(page);
  let sockets = 0;
  await page.routeWebSocket(/^wss:/, () => { sockets++; });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?demo=voice");
  await page.getByLabel("Keep local clips").check();
  await page.getByRole("button", { name: "Local meter" }).click();
  for (const [step, level] of [["room", 0], ["whisper", 0.005], ["talk", 0.05], ["scream", 0.5]] as const) {
    await tone(page, level);
    await page.getByRole("button", { name: "Measure " + step }).click();
    await expect(page.getByRole("button", { name: "Listening…" })).toHaveCount(0);
  }
  await expect(page.getByRole("status")).toHaveText("ready");
  await tone(page, 0);
  await page.getByRole("button", { name: "Start test" }).click();
  await tone(page, 0.05);
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuetext", "talk");
  await expect(page.getByRole("button", { name: /Download my clips/ })).toBeEnabled();
  await page.getByRole("button", { name: "Stop mic" }).click();
  expect(sockets).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("permission denied explains how to retry", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: async () => { throw new DOMException("", "NotAllowedError"); } },
    });
  });
  await page.goto("/?demo=voice");
  await page.getByRole("button", { name: "Local meter" }).click();
  await expect(page.getByRole("status")).toHaveText("denied");
  await expect(page.getByRole("alert")).toContainText("Allow microphone access");
});

test("a missing token falls back without a socket", async ({ page }) => {
  await fakeMic(page);
  let sockets = 0;
  await page.routeWebSocket(/^wss:/, () => { sockets++; });
  await page.goto("/?demo=voice");
  await page.getByRole("button", { name: "Connect AssemblyAI" }).click();
  await expect(page.getByRole("status")).toHaveText("refused");
  expect(sockets).toBe(0);
});

test("solo warms up first, and keeps the round when the recognition socket drops", async ({ page }) => {
  await fakeMic(page);
  await page.route("**/src/voice/token.ts*", route => route.fulfill({
    contentType: "text/javascript",
    body: 'export const voiceToken = () => async () => ({ ok: true, token: "fixture" });',
  }));
  let disconnect: (() => void) | undefined;
  const words = ["left", "right", "front", "back", "grab"];
  await page.routeWebSocket(/^wss:\/\/streaming\.assemblyai\.com\//, socket => {
    let turn_order = 0;
    socket.onMessage(data => {
      if (typeof data !== "string" || JSON.parse(data).type !== "ForceEndpoint") return;
      const transcript = words[turn_order] ?? "";
      socket.send(JSON.stringify({ type: "Turn", turn_order: turn_order++, end_of_turn: true, transcript }));
    });
    socket.send(JSON.stringify({
      type: "Begin", configuration: { model: "assemblyai-stt-3-7-realtime-agent", mode: "manual" },
      expires_at: Math.floor(Date.now() / 1000) + 600,
    }));
    disconnect = () => { void socket.close({ code: 1011 }); };
  });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  const round = page.getByRole("region", { name: "How to control Santa" });
  for (const word of words) {
    await expect(round.getByText(word, { exact: true })).not.toHaveAttribute("data-heard");
    await tone(page, 0.05);
    await page.waitForTimeout(260);
    await tone(page, 0);
    await expect(round.locator("li", { hasText: word })).toHaveAttribute("data-heard", "true");
  }
  await expect(page.locator(".announcer")).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click(); // The announcer.
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", "aiming");
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])))
    .not.toMatch(/room|whisper|talk|scream|left|right|front|back/i);
  await tone(page, 0.5);
  await expect(page.getByRole("meter", { name: "Volume" })).not.toHaveCSS("transform", "matrix(0, 0, 0, 1, 0, 0)");
  disconnect!();
  await expect(page.getByRole("button", { name: "Retry mic" })).toBeVisible();
  await expect(page.locator(".arcade")).toHaveCount(0);
  await tone(page, 0);
  await page.getByRole("button", { name: "Retry mic" }).click();
  await expect(page.locator(".score").first()).toContainText("10");
  await expect(round).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", /plunging|grabbing|lifting|carrying/);
});

test("voice choices, repeated grabs and steering survive a jackpot round", async ({ page }) => {
  // The audio worklet has its own clock. Run the full game in real time so
  // skipping flight animations cannot trip the stalled-mic watchdog.
  test.setTimeout(50_000);
  await fakeMic(page);
  // This filling and start put him over a present, so a grab catches without steering.
  await page.addInitScript(() => { Math.random = () => 137 / 256; });
  await page.route("**/src/voice/token.ts*", route => route.fulfill({
    contentType: "text/javascript",
    body: 'export const voiceToken = () => async () => ({ ok: true, token: "fixture" });',
  }));
  let endpoints = 0;
  let current = "";
  let disconnect: () => void;
  await page.routeWebSocket(/^wss:\/\/streaming\.assemblyai\.com\//, socket => {
    let order = 0;
    socket.onMessage(data => {
      if (typeof data !== "string" || JSON.parse(data).type !== "ForceEndpoint") return;
      socket.send(JSON.stringify({ type: "Turn", turn_order: order++, end_of_turn: true, transcript: current }));
      endpoints++;
    });
    socket.send(JSON.stringify({
      type: "Begin", configuration: { model: "assemblyai-stt-3-7-realtime-agent", mode: "manual" },
      expires_at: Math.floor(Date.now() / 1000) + 600,
    }));
    disconnect = () => { void socket.close({ code: 1011 }); };
  });
  const say = async (phrase: string, duration = 200) => {
    const before = endpoints;
    current = phrase;
    await tone(page, 0.2);
    await page.waitForTimeout(duration);
    await tone(page, 0);
    await expect.poll(() => endpoints).toBe(before + 1);
  };
  const phase = (name: string) => expect(page.locator(".arcade")).toHaveAttribute("data-phase", name);
  async function grab(risk = false) {
    await say("grab grab");
    await phase("plunging");
    await expect(page.locator(".arcade")).toHaveAttribute("data-phase", risk ? "aiming" : "deciding", {
      timeout: 12_000,
    });
  }
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Play solo" }).click();
  await expect(page.getByRole("heading", { name: "How to control Santa" })).toBeVisible();
  await say("left right front back grab");
  await expect(page.locator(".announcer")).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click(); // The announcer.
  await phase("aiming");
  await expect(page.locator(".heard > *")).toHaveCount(0);
  await grab();
  await say("don't try for jackpot", 850);
  await phase("deciding");
  await expect(page.getByRole("button", { name: "Keep it" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Try for jackpot" })).toBeEnabled();
  await say("Try for jackpot!", 850);
  await phase("risking");
  await grab(true);
  await grab();
  disconnect!();
  await expect(page.getByRole("button", { name: "Keep it" })).toBeEnabled();
  await page.getByRole("button", { name: "Retry mic" }).click();
  await expect(page.getByText("Say or tap your choice")).toBeVisible();
  await say("Keep it.");
  await phase("aiming");
  await say("backback");
  await expect(page.locator(".heard b")).toHaveCount(2);
});
