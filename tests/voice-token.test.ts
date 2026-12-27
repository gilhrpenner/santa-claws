// @vitest-environment edge-runtime
import { DAY, RateLimiter } from "@convex-dev/rate-limiter";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, components, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const player = { playerKey: "a".repeat(64) };
const modules = import.meta.glob("../convex/**/*.{ts,js}");
function backend() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-26T23:56Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("voice is opt-in and a missing key makes no request", async () => {
  const t = backend();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const token = () => t.action(api.voice.getToken, { playerKey: "local" });
  vi.stubEnv("VOICE_ENABLED", "false");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "mock");
  expect(await token()).toEqual({ ok: false, reason: "voice unavailable" });
  vi.stubEnv("VOICE_ENABLED", "true");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "");
  expect(await token()).toEqual({ ok: false, reason: "voice unavailable" });
  expect(fetch).not.toHaveBeenCalled();
});

test("restricts access and duration, hides upstream failures and bounds requests per player", async () => {
  const t = backend();
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ token: "fixture" }))
    .mockResolvedValueOnce(new Response("unavailable", { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("VOICE_ENABLED", "true");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "mock");
  await t.mutation(api.players.join, player);
  expect(await t.action(api.voice.getToken, { playerKey: "f".repeat(64) })).toEqual({
    ok: false, reason: "voice unavailable",
  });
  expect(fetch).not.toHaveBeenCalled();
  const token = () => t.action(api.voice.getToken, player);
  expect(await token()).toEqual({ ok: true, token: "fixture" });
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe("https://token.assemblyai.com/v1/token");
  expect(options.method).toBe("POST");
  expect(JSON.parse(options.body)).toEqual({
    product: "streaming", expires_in_seconds: 15, max_session_duration_seconds: 600,
    access: {
      speech_to_speech: { enabled: false }, sync: { enabled: false }, dictation: { enabled: false },
      tts: { enabled: false }, llm_gateway: { enabled: false },
    },
  });
  expect(await token()).toEqual({ ok: false, reason: "voice unavailable" });
  expect(await token()).toEqual({ ok: false, reason: "rate limited" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("rejects empty keys and caps global starts at five in a minute", async () => {
  const t = backend();
  const reserve = (playerKey: string) => t.mutation(internal.voice.reserve, { playerKey });
  await expect(reserve("")).rejects.toThrow("Invalid player");
  for (let i = 0; i < 6; i++) {
    const playerKey = String(i).repeat(64);
    await t.mutation(api.players.join, { playerKey });
    expect(await reserve(playerKey)).toBe(i < 5);
  }
});

test("the 300th reservation closes the budget until midnight UTC", async () => {
  const t = backend();
  const limits = new RateLimiter(components.rateLimiter, {
    voiceDaily: { kind: "fixed window", rate: 300, period: DAY, start: 0 },
  });
  await t.run(ctx => limits.limit(ctx, "voiceDaily", { count: 299 }));
  await t.mutation(api.players.join, player);
  const reserve = () => t.mutation(internal.voice.reserve, player);
  expect(await reserve()).toBe(true);
  vi.setSystemTime(new Date("2026-12-26T23:59Z"));
  expect(await reserve()).toBe(false);
  vi.setSystemTime(new Date("2026-12-27T00:00Z"));
  expect(await reserve()).toBe(true);
});
