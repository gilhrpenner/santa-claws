import { expect, type Page } from "@playwright/test";

type Item = {
  name: string;
  value: number;
  trace_id: string;
  attributes: Record<string, { value: string }>;
};

/** Turns reporting on for this page only. Every envelope stays in the test. */
export async function capture(page: Page) {
  const bodies: string[] = [];
  await page.route("https://sentry.invalid/**", (route) => {
    bodies.push(route.request().postData() ?? "");
    return route.fulfill({ status: 200, body: "{}", headers: { "access-control-allow-origin": "*" } });
  });
  await page.route("**/src/instrument.ts*", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const next = body.replace('"VITE_SENTRY_DSN": ""', '"VITE_SENTRY_DSN": "https://test@sentry.invalid/1"');
    expect(next).not.toBe(body);
    await route.fulfill({ response, body: next });
  });
  return bodies;
}

export const parse = (bodies: string[]) =>
  bodies.map((body) => body.trim().split("\n").map((line) => JSON.parse(line)));

/** Every metric the browser really sent, checked against all that is allowed in an envelope. */
export function metrics(bodies: string[]) {
  return parse(bodies).filter(([, item]) => item.type === "trace_metric").flatMap(([header, , payload]) => {
    expect(Object.keys(header).sort()).toEqual(["sdk"]);
    expect(Object.keys(payload).sort()).toEqual(["ingest_settings", "items", "version"]);
    expect(payload.ingest_settings).toEqual({ infer_ip: "never", infer_user_agent: "never" });
    return (payload.items as Item[]).map((item) => {
      expect(["attributes", "name", "timestamp", "trace_id", "type", "unit", "value"])
        .toEqual(expect.arrayContaining(Object.keys(item)));
      const { "sentry.environment": environment, "sentry.timestamp.sequence": _, ...labels } = item.attributes;
      expect(environment.value).toBe("development");
      return {
        name: item.name,
        value: item.value,
        trace: item.trace_id,
        labels: Object.fromEntries(Object.entries(labels).map(([key, { value }]) => [key, value])),
      };
    });
  });
}

export const hide = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
});
