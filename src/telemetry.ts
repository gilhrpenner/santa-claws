import * as Sentry from "@sentry/react";

const mode = ["solo", "room"] as const;
const renderer = ["flat", "high", "low"] as const;

/**
 * Everything the game may measure. A number and these fixed labels are all that can leave the page.
 * `perPage` bounds the cost of one page load. See docs/MONITORING.md.
 */
const schema = {
  "render.scene_ready": {
    type: "distribution", unit: "millisecond", max: 120_000, perPage: 1, labels: { renderer: ["high", "low"] },
  },
  "voice.recognition_latency": {
    type: "distribution", unit: "millisecond", max: 20_000, perPage: 50, labels: { mode },
  },
  "voice.microphone": {
    type: "counter", unit: undefined, max: 1, perPage: 20,
    labels: {
      mode,
      result: ["ready", "denied", "refused", "failed", "timeout"],
      stage: ["asking", "connecting", "live", "reconnecting"],
    },
  },
  "game.grab": {
    type: "counter", unit: undefined, max: 1, perPage: 60,
    labels: {
      mode,
      round: ["regular", "jackpot"],
      result: ["caught", "slipped", "miss", "snatched", "lost"],
    },
  },
  "render.frame_time_p95": {
    type: "distribution", unit: "millisecond", max: 2000, perPage: 10, labels: { mode, renderer },
  },
  "render.frame_rate": {
    type: "distribution", unit: undefined, max: 500, perPage: 10, labels: { mode, renderer },
  },
} as const;

type Schema = typeof schema;
export type MetricName = keyof Schema;
export type Labels<N extends MetricName> = {
  [K in keyof Schema[N]["labels"]]: Schema[N]["labels"][K] extends readonly (infer V)[] ? V : never;
};
export type Mode = (typeof mode)[number];
export type Renderer = (typeof renderer)[number];
type Metric = Parameters<NonNullable<Sentry.BrowserOptions["beforeSendMetric"]>>[0];

/**
 * The last stop before the SDK. It builds a new metric from the schema instead of removing what looks
 * private, because the SDK adds user and scope attributes first.
 */
export function metricFilter() {
  const sent = new Map<string, number>();
  return ({ name, type, value, attributes }: Metric): Metric | null => {
    if (!Object.hasOwn(schema, name)) return null;
    const rule = schema[name as MetricName];
    if (type !== rule.type || !Number.isFinite(value) || value < 0) return null;
    const labels: Record<string, string> = {};
    for (const [key, allowed] of Object.entries(rule.labels)) {
      const label = (allowed as readonly unknown[]).find((option) => option === attributes?.[key]);
      if (typeof label !== "string") return null;
      labels[key] = label;
    }
    const count = sent.get(name) ?? 0;
    if (count >= rule.perPage) return null;
    sent.set(name, count + 1);
    return {
      name,
      type,
      unit: rule.unit,
      value: type === "counter" ? 1 : Math.min(rule.max, Math.round(value)),
      attributes: labels,
    };
  };
}

/** False without a DSN. Then nothing should be measured either. */
export const monitoring = () => !!Sentry.getClient();

export function record<N extends MetricName>(name: N, value: number, labels: Labels<N>) {
  const client = Sentry.getClient();
  if (!client) return;
  // The SDK stamps a trace ID after beforeSendMetric. A new scope has a new random one,
  // so the metrics of one page cannot be joined to each other or to an error.
  const scope = new Sentry.Scope();
  scope.setClient(client);
  const options = { attributes: labels, unit: schema[name].unit, scope };
  if (schema[name].type === "counter") Sentry.metrics.count(name, value, options);
  else Sentry.metrics.distribution(name, value, options);
}
