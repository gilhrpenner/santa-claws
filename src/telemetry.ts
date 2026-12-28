import type * as Sentry from "@sentry/react";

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

export type Metric = Parameters<NonNullable<Sentry.BrowserOptions["beforeSendMetric"]>>[0];

export type MetricSink = (
  name: MetricName,
  value: number,
  labels: Record<string, string>,
  type: "counter" | "distribution",
  unit?: string,
) => void;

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

let state: "pending" | "active" | "disabled" = "pending";
let sink: MetricSink | null = null;
const pending: { name: MetricName; value: number; labels: Record<string, string> }[] = [];
const listeners = new Set<() => void>();

/** Connects the asynchronously loaded Sentry SDK, or disables queuing when no DSN is configured. */
export function setMetricSink(next: MetricSink | null) {
  sink = next;
  state = next ? "active" : "disabled";
  const queued = pending.splice(0);
  if (next) {
    for (const item of queued) {
      const rule = schema[item.name];
      next(item.name, item.value, item.labels, rule.type, rule.unit);
    }
  }
  for (const listener of listeners) listener();
}

export function onMonitoringChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** False without a DSN. Then nothing should be measured either. */
export const monitoring = () => state === "active";

export function record<N extends MetricName>(name: N, value: number, labels: Labels<N>) {
  const rule = schema[name];
  if (sink) {
    sink(name, value, labels as Record<string, string>, rule.type, rule.unit);
    return;
  }
  if (state === "pending" && pending.length < 160) {
    pending.push({ name, value, labels: { ...(labels as Record<string, string>) } });
  }
}
