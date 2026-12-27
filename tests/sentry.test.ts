import * as Sentry from "@sentry/react";
import { afterEach, expect, test, vi } from "vitest";

afterEach(async () => {
  await Sentry.close(1000);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("the browser SDK sends only sanitized exceptions and startup timing", async () => {
  const requests: RequestInit[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    requests.push(init);
    return new Response();
  });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("location", new URL("https://private.invalid/"));
  vi.stubEnv("VITE_SENTRY_DSN", "https://test@sentry.invalid/1");
  vi.stubEnv("DEV", true);
  await import("../src/instrument");

  const marker = "PRIVATE_SENTINEL";
  const filename = `${location.origin}/assets/game-aB8_7-2D.js?${marker}#${marker}`;
  const debugId = "11111111-2222-4333-8444-555555555555";
  Sentry.captureEvent({
    user: { id: marker },
    request: { url: marker, data: marker },
    extra: { detail: marker },
    breadcrumbs: [{ message: marker }],
    tags: { room: marker },
    contexts: { react: { componentStack: marker } },
    environment: marker,
    release: marker,
    exception: {
      values: [{
        type: marker,
        value: marker,
        stacktrace: {
          frames: [
            { filename, lineno: 1, colno: 12, function: marker, vars: { marker } },
            { filename: `${location.origin}/assets/${marker}.js` },
            { filename: `https://other.invalid/assets/${marker}-12345678.js` },
          ],
        },
      }],
    },
    debug_meta: {
      images: [
        { type: "sourcemap", code_file: filename, debug_id: debugId },
        { type: "sourcemap", code_file: filename, debug_id: marker },
      ],
    },
  }, { attachments: [{ filename: marker, data: marker }] });
  Sentry.captureEvent({ message: marker });
  Sentry.startInactiveSpan({ name: marker }).end();
  window.dispatchEvent(new Event("load"));
  await Sentry.flush(1000);

  expect(requests).toHaveLength(2);
  for (const request of requests) {
    expect(request).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
    expect(request.body).toBeTypeOf("string");
    expect(request.body).not.toMatch(/PRIVATE_SENTINEL|private\.invalid|attachment/);
  }
  const envelopes = requests.map(({ body }) => String(body).split("\n"));
  const payload = (type: string) => {
    const envelope = envelopes.find(([, item]) => JSON.parse(item).type === type);
    expect(envelope).toHaveLength(3);
    return JSON.parse(envelope![2]);
  };
  const spans = payload("span");
  expect(Sentry.getClient()?.getDataCollectionOptions().userInfo).toBe(false);
  expect(spans.items).toMatchObject([{ name: "Santa Claws startup", attributes: {} }]);
  const event = payload("event");
  const file = "app:///assets/game-aB8_7-2D.js";
  expect(event.sdk.settings.infer_ip).toBe("never");
  expect(event.exception.values).toEqual([{
    type: "Error",
    value: "Santa Claws application error",
    stacktrace: { frames: [{ filename: file, lineno: 1, colno: 12 }] },
  }]);
  expect(event.debug_meta.images).toEqual([{ type: "sourcemap", code_file: file, debug_id: debugId }]);
});
