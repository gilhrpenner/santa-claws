import * as Sentry from "@sentry/react";
import { expect, test, vi } from "vitest";

// Apart from sentry.test.ts because the SDK keeps the first fetch it finds.
test("metrics leave with a number and fixed labels, whatever the page adds to them", async () => {
  const bodies: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return new Response();
  });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("location", new URL("https://private.invalid/?room=PRIVATE_SENTINEL"));
  vi.stubEnv("VITE_SENTRY_DSN", "https://test@sentry.invalid/1");
  await import("../src/instrument");
  const { record } = await import("../src/telemetry");

  const marker = "PRIVATE_SENTINEL";
  Sentry.setUser({ id: marker, email: marker, username: marker });
  Sentry.setTag("room", marker);
  Sentry.setAttributes({ transcript: marker });
  Sentry.getIsolationScope().setAttributes({ token: marker });
  record("voice.recognition_latency", 412.6, { mode: "solo", transcript: marker } as { mode: "solo" });
  record("game.grab", 1, { mode: "room", round: "regular", result: "slipped" });
  // None of these fit the schema.
  record("game.grab", 1, { mode: "room", round: "regular", result: marker as "miss" });
  record("render.frame_rate", NaN, { mode: "solo", renderer: "flat" });
  Sentry.metrics.count(marker);
  Sentry.metrics.gauge("game.grab", 1, { attributes: { mode: "solo", round: "regular", result: "miss" } });
  Sentry.metrics.count("toString");
  Sentry.logger.info(marker);
  await Sentry.flush(1000);

  expect(bodies.join()).not.toMatch(/PRIVATE_SENTINEL|private\.invalid/);
  const envelopes = bodies.map((body) => body.split("\n").map((line) => JSON.parse(line)));
  expect(envelopes.map(([, item]) => item.type)).toEqual(["trace_metric"]);
  const { items } = envelopes[0][2];
  const sdk = {
    "sentry.environment": { type: "string", value: "test" },
    "sentry.timestamp.sequence": { type: "integer", value: expect.any(Number) },
  };
  const label = (value: string) => ({ type: "string", value });
  const stamp = { timestamp: expect.any(Number), trace_id: expect.stringMatching(/^[\da-f]{32}$/) };
  expect(items).toEqual([
    {
      ...stamp, name: "voice.recognition_latency", type: "distribution", unit: "millisecond", value: 413,
      attributes: { ...sdk, mode: label("solo") },
    },
    {
      ...stamp, name: "game.grab", type: "counter", value: 1,
      attributes: { ...sdk, mode: label("room"), round: label("regular"), result: label("slipped") },
    },
  ]);
  // Not joined to each other, nor to an error or the startup trace.
  const page = Sentry.getCurrentScope().getPropagationContext().traceId;
  expect(new Set([page, ...items.map((item: { trace_id: string }) => item.trace_id)]).size).toBe(3);
});
