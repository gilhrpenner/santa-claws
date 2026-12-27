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
  await expect(page.getByText(/Queue · grab-only/)).toBeVisible();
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

test("permission denied offers keys", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: async () => { throw new DOMException("", "NotAllowedError"); } },
    });
  });
  await page.goto("/?demo=voice");
  await page.getByRole("button", { name: "Local meter" }).click();
  await expect(page.getByRole("status")).toHaveText("denied");
  await expect(page.getByRole("alert")).toContainText("keys");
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

test("solo listens only after setup and falls back on the same turn when the socket drops", async ({ page }) => {
  await fakeMic(page);
  await page.route("**/src/voice/token.ts*", route => route.fulfill({
    contentType: "text/javascript",
    body: 'export const voiceToken = () => async () => ({ ok: true, token: "fixture" });',
  }));
  let disconnect: (() => void) | undefined;
  await page.routeWebSocket(/^wss:\/\/streaming\.assemblyai\.com\//, socket => {
    socket.send(JSON.stringify({
      type: "Begin", configuration: { model: "assemblyai-stt-3-7-realtime-agent", mode: "manual" },
      expires_at: Math.floor(Date.now() / 1000) + 600,
    }));
    disconnect = () => { void socket.close({ code: 1011 }); };
  });
  await page.goto("/?view=flat");
  await page.getByRole("button", { name: "Yell", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stay quiet" })).toBeVisible();
  await expect(page.locator(".arcade")).toHaveCount(0);
  await page.getByRole("button", { name: "Skip setup" }).click();
  await expect(page.getByText("Yell to steer · Grab to drop")).toBeVisible();
  await tone(page, 0.5);
  await expect(page.locator(".charge span")).not.toHaveCSS("transform", "matrix(0, 0, 0, 1, 0, 0)");
  disconnect!();
  await expect(page.getByText("Mic off · Use keys or touch")).toBeVisible();
  await expect(page.locator(".score").first()).toContainText("10");
  await page.keyboard.press("Space");
  await expect(page.locator(".arcade")).toHaveAttribute("data-phase", /plunging|grabbing|lifting|carrying/);
});
