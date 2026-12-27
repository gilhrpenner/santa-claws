// One live four-player Claw Rush in four Anchor cloud browsers. See docs/ANCHOR.md.
import { chromium, expect, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import {
  sameResults, installMic, redact, sessionRequest, words,
  type Clips, type Seen, type Spoken, type TestMic,
} from "./anchor-lib.ts";

declare global {
  interface Window { anchorMic: TestMic; anchorSeen: Seen }
}

const APP = "https://santa-claws.gilpenner.workers.dev/?view=flat";
const API = "https://api.anchorbrowser.io/v1";
const DEPLOYMENT = "tame-hornet-614";
const VOICES = ["Samantha", "Daniel", "Karen", "Moira"];
const QUIET = 0.1;
const TALK = 0.4;
const LOUD = 1;

const run = promisify(execFile);
const started = Date.now();
const log = (text: string) => console.log(((Date.now() - started) / 1000).toFixed(1).padStart(6) + "s  " + text);

/** Each word from a stock system voice. The files last only as long as this function. */
async function speech(voice: string) {
  const folder = await mkdtemp(join(tmpdir(), "santa-anchor-"));
  try {
    const clips = {} as Clips;
    for (const word of words) {
      const raw = join(folder, word + ".aiff");
      const wav = join(folder, word + ".wav");
      await run("say", ["-v", voice, "-r", "150", "-o", raw, word]);
      await run("ffmpeg", [
        "-v", "error", "-i", raw, "-ac", "1", "-ar", "24000",
        "-af", "silenceremove=start_periods=1:start_threshold=-50dB", wav,
      ]);
      clips[word] = (await readFile(wav)).toString("base64");
    }
    return clips;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function apiKey() {
  if (process.env.ANCHORBROWSER_API_KEY) return process.env.ANCHORBROWSER_API_KEY;
  // A bare deployment name. With a prod: prefix this CLI falls back to the local deployment.
  const { stdout } = await run("npx", ["convex", "env", "get", "ANCHORBROWSER_API_KEY", "--deployment", DEPLOYMENT]);
  const key = stdout.trim();
  if (!key) throw new Error("No ANCHORBROWSER_API_KEY");
  return key;
}

type Session = { id: string; seat: number };
type Player = {
  page: Page;
  seat: number;
  errors: number;
  sockets: { opened: number; audio: number; finals: number };
};
const sessions: Session[] = [];
const creating = new Set<Promise<unknown>>();
const players: Player[] = [];
let key = "";
let cleaning: Promise<void> | undefined;

async function anchor(method: string, path: string, body?: object) {
  const response = await fetch(API + path, {
    method,
    headers: { "anchor-api-key": key, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  return { status: response.status, wait: Number(response.headers.get("retry-after")), json: await response.json().catch(() => ({})) };
}

async function open(seat: number, clips: Clips) {
  const create = (async () => {
    let made = await anchor("POST", "/sessions", sessionRequest());
    if (made.status === 429) {
      log("Session rate limit. One retry.");
      await sleep(Math.min(60, made.wait || 60) * 1000);
      made = await anchor("POST", "/sessions", sessionRequest());
    }
    if (!made.json.data?.id) {
      throw new Error("Session " + (seat + 1) + " refused: " + made.status + " " + (made.json.error?.message ?? ""));
    }
    sessions.push({ id: made.json.data.id, seat });
    return made.json.data.cdp_url as string;
  })();
  creating.add(create);
  const browser = await chromium.connectOverCDP(await create, { timeout: 45_000 });
  const context = browser.contexts()[0];
  // Synthetic players are not production errors.
  await context.route(/sentry\.io/, (route) => route.abort());
  await context.addInitScript(installMic, clips);
  const page = context.pages()[0] ?? (await context.newPage());
  const player: Player = { page, seat, errors: 0, sockets: { opened: 0, audio: 0, finals: 0 } };
  page.on("pageerror", () => player.errors++);
  // Count frames by type. Their content is dropped here.
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).hostname !== "streaming.assemblyai.com") return;
    player.sockets.opened++;
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string" && payload.some((byte) => byte !== 0)) player.sockets.audio++;
    });
    socket.on("framereceived", ({ payload }) => {
      if (/"end_of_turn"\s*:\s*true/.test(String(payload))) player.sockets.finals++;
    });
  });
  players.push(player);
  await page.goto(APP, { waitUntil: "domcontentloaded", timeout: 45_000 });
  return player;
}

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const say = (page: Page, word: Spoken, gain: number) =>
  page.evaluate(([w, g]) => window.anchorMic.say(w, g), [word, gain] as const);
const warm = (page: Page) => page.evaluate(() => window.anchorSeen.warm);

/** The audio clock must run in the cloud VM before it is worth opening more browsers. */
async function probe(page: Page) {
  const inputs = await page.evaluate(async () =>
    (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput").length);
  await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (stream.getAudioTracks()[0]?.readyState !== "live") throw new Error("No synthetic track");
  });
  const before = await page.evaluate(() => window.anchorMic.clock());
  await say(page, "left", LOUD);
  let peak = 0;
  for (let i = 0; i < 8; i++) {
    peak = Math.max(peak, await page.evaluate(() => window.anchorMic.loudness()));
    await sleep(60);
  }
  const ran = (await page.evaluate(() => window.anchorMic.clock())) - before;
  log("Probe: real audio inputs " + inputs + ", audio clock +" + ran.toFixed(2) + "s, synthetic peak " + peak.toFixed(2));
  if (ran < 0.2 || peak < 0.05) throw new Error("Web Audio does not run in this cloud browser");
}

/** Say each word to the real recogniser until the game ticks it off, three tries at most. */
async function warmUp({ page, seat }: Player) {
  await expect(page.locator(".warm-up")).toBeVisible({ timeout: 25_000 });
  await sleep(700);
  let said = 0;
  for (let round = 0; round < 3; round++) {
    for (const [i, word] of words.entries()) {
      if ((await warm(page))[i]) continue;
      said++;
      await say(page, word, TALK);
      await sleep(1300);
    }
    await sleep(500);
    if ((await warm(page)).filter(Boolean).length === words.length) break;
  }
  const heard = (await warm(page)).filter(Boolean).length;
  const skip = button(page, "Skip");
  if (heard < words.length && (await skip.isEnabled().catch(() => false))) await skip.click().catch(() => {});
  log("Player " + (seat + 1) + ": warm-up recognised " + heard + "/5 words from " + said + " spoken");
  return { heard, said };
}

/** Start together to exercise contested claims, then split across the pile.
 * A silent or disconnected mic cannot be masked by a keyboard fallback. */
async function race(all: Player[]) {
  await Promise.all(all.map(({ page }) => expect(page.locator('[data-race-phase="aiming"]'))
    .toBeVisible({ timeout: 25_000 })));
  const start = Date.now();
  const directions = ["left", "right", "front", "back"] as const;
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(Math.max(0, start + attempt * 4500 - Date.now()));
    await Promise.all(all.map(async ({ page, seat }) => {
      if (!await page.locator('[data-race-phase="aiming"]').count()) return;
      if (attempt) {
        await say(page, directions[(seat + attempt - 1) % 4], attempt === 1 ? QUIET : LOUD);
        await sleep(1450);
      }
      await say(page, "grab", LOUD);
    }));
  }
  return Promise.all(all.map(async ({ page }) => {
    const rows = page.locator("[data-race-seat][data-balls][data-cents]");
    await expect(rows).toHaveCount(4, { timeout: 45_000 });
    return rows.evaluateAll((nodes) => nodes.map((row) => ({
      seat: Number(row.getAttribute("data-race-seat")),
      balls: Number(row.getAttribute("data-balls")),
      cents: Number(row.getAttribute("data-cents")),
      rank: Number(row.getAttribute("data-rank")),
      winner: row.getAttribute("data-winner") === "true",
    })));
  }));
}

function cleanUp() {
  return (cleaning ??= (async () => {
    await Promise.allSettled(creating);
    await Promise.allSettled(players.map(({ page }) =>
      button(page, "Leave room").click({ timeout: 4000 })));
    if (players.length) await sleep(800);
    for (const { id, seat } of sessions) {
      let ended = false;
      for (let i = 0; i < 3 && !ended; i++) {
        const { status } = await anchor("DELETE", "/sessions/" + id).catch(() => ({ status: 0 }));
        ended = status === 200 || status === 404;
        if (!ended) await sleep(1000);
      }
      log("Browser " + (seat + 1) + (ended ? " ended" : " DID NOT END. It expires after 8 minutes."));
      if (!ended) process.exitCode = 1;
    }
    await sleep(sessions.length ? 3000 : 0);
    let credits = 0;
    let running = 0;
    for (const { id } of sessions) {
      const { json } = await anchor("GET", "/sessions/" + id).catch(() => ({ json: {} as any }));
      credits += Number(json.data?.credits_used) || 0;
      if (json.data?.status === "running") running++;
    }
    if (sessions.length) log("Sessions still running: " + running + ". Credits reported: " + credits.toFixed(3));
  })());
}

async function main() {
  const clips = await Promise.all(VOICES.map(speech));
  key = await apiKey();
  const auth = await anchor("GET", "/sessions/all/status");
  if (auth.status !== 200) throw new Error("Anchor refused the key: " + auth.status);

  const host = await open(0, clips[0]);
  await probe(host.page);
  const rest = await Promise.all([1, 2, 3].map((seat) => open(seat, clips[seat])));
  const all = [host, ...rest];
  log("Four separate cloud browsers open");

  await host.page.getByRole("button", { name: /Claw Rush/ }).click();
  await button(host.page, "Create room").click();
  await expect(host.page).toHaveURL(/room=[A-Z2-9]{5}/, { timeout: 15_000 });
  const code = new URL(host.page.url()).searchParams.get("room")!;
  for (const { page } of rest) {
    await page.getByRole("button", { name: /Claw Rush/ }).click();
    await page.getByLabel("Room code").fill(code);
    await button(page, "Join").click();
  }
  await expect(host.page.locator(".guest-list li[data-seat]")).toHaveCount(4, { timeout: 15_000 });
  log("Four players in one private room");

  const seated = async (player: Player) => {
    await button(player.page, /^(Ready up|Enable mic|Retry mic)$/).click();
    return warmUp(player);
  };
  let tries = await Promise.allSettled(all.map(seated));
  if (tries.some((t) => t.status === "rejected")) {
    // Usually the shared limit of five voice tokens a minute. Everybody retries once in a new window.
    const alerts = await Promise.all(all.map(({ page }) => page.getByRole("alert").count()));
    log("Mic setup failed for " + tries.filter((t) => t.status === "rejected").length +
      " players, " + alerts.filter(Boolean).length + " with a mic alert. One retry.");
    await Promise.all(all.map(({ page }) => page.evaluate(() => { window.anchorSeen.warm = []; })));
    await sleep(61_000);
    tries = await Promise.allSettled(all.map(seated));
  }
  const warmUps = tries.map((t) => {
    if (t.status === "rejected") throw t.reason;
    return t.value;
  });
  await button(host.page, /^Start (match|race)$/i).click({ timeout: 20_000 });
  log("Match started");

  const boards = await race(all);
  const agree = sameResults(boards);
  const observations = await Promise.all(all.map(({ page }) => page.evaluate(() => window.anchorSeen)));
  const caught = boards[0].reduce((sum, row) => sum + row.balls, 0);
  const live = observations.every((s) => s.attempts >= 2 && s.maxBalls > 0 && !s.leaked);
  console.log(JSON.stringify({
    warmUpWordsRecognised: warmUps.map((w) => w.heard + "/5 from " + w.said),
    grabsByVoice: observations.map((s) => s.attempts),
    highestLiveCount: observations.map((s) => s.maxBalls),
    observedHeatLevels: observations.map((s) => [...new Set(s.heat)]),
    earlyPrices: observations.some((s) => s.leaked),
    recognition: all.map(({ sockets }) => sockets),
    caught,
    finalScoresAgree: agree,
    pageErrors: all.map((p) => p.errors),
  }, null, 2));
  const pass = agree && live && all.every((p) => !p.errors && p.sockets.audio > 0) &&
    warmUps.every((w) => w.heard === 5);
  log(pass ? "PASS" : agree ? "FAIL: the match finished, but not every check passed" : "FAIL: final scores differ");
  if (!pass) process.exitCode = 1;
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void cleanUp().finally(() => process.exit(130)));
}
try {
  await main();
} catch (error) {
  log("FAIL: " + redact(error));
  process.exitCode = 1;
} finally {
  await cleanUp();
}
process.exit();
