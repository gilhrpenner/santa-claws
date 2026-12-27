import * as Sentry from "@sentry/react";
import { metricFilter } from "./telemetry";

const dsn = import.meta.env.VITE_SENTRY_DSN;
const startupName = "Santa Claws startup";

// Use the same virtual URL for frames and debug images. Debug IDs resolve
// source maps without sending the host, room URL, query string or fragment.
function sourceUrl(filename?: string) {
  if (!filename?.startsWith(location.origin + "/")) return;
  const path = filename.slice(location.origin.length).split(/[?#]/)[0];
  const asset = /^\/assets\/[\w.-]+-[\w-]{8}\.js$/.test(path);
  const source = import.meta.env.DEV && /^\/(src|shared)\/([\w-]+\/)*[\w.-]+\.[jt]sx?$/.test(path);
  if (asset || source) return "app://" + path;
}

if (dsn) {
  const filterMetric = metricFilter();
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    // In SDK 11 dataCollection replaces sendDefaultPii.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    } satisfies Sentry.ExhaustiveDataCollection,
    transportOptions: { fetchOptions: { credentials: "omit", referrerPolicy: "no-referrer" } },
    sendClientReports: false,
    defaultIntegrations: false,
    integrations: [Sentry.globalHandlersIntegration(), Sentry.dedupeIntegration()],
    tracesSampler: ({ name }) => name === startupName ? (import.meta.env.DEV ? 1 : 0.1) : 0,
    tracePropagationTargets: [],
    beforeSendSpan: (span) => ({
      ...span,
      name: startupName,
      attributes: {},
      links: [],
    }),
    beforeSendLog: () => null,
    beforeSendMetric(metric) {
      const safe = filterMetric(metric);
      return safe && {
        ...safe,
        attributes: {
          ...safe.attributes,
          "sentry.environment": import.meta.env.MODE,
          "sentry.release": Sentry.getClient()?.getOptions().release,
        },
      };
    },
    beforeSend(event, hint) {
      // Errors can contain player speech. Only send code locations and error classes.
      hint.attachments = [];
      if (!event.exception?.values?.length) return null;
      return {
        type: undefined,
        event_id: event.event_id,
        timestamp: event.timestamp,
        level: event.level,
        platform: "javascript",
        environment: import.meta.env.MODE,
        release: Sentry.getClient()?.getOptions().release,
        debug_meta: {
          images: event.debug_meta?.images?.flatMap(({ type, code_file, debug_id }) => {
            if (type !== "sourcemap" || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(debug_id)) return [];
            const file = sourceUrl(code_file);
            return file ? [{ type: "sourcemap" as const, code_file: file, debug_id }] : [];
          }),
        },
        exception: {
          values: event.exception.values.map(({ type, stacktrace }) => ({
            type: /^(Type|Reference|Syntax|Range|URI|Eval)?Error$/.test(type ?? "")
              ? type
              : "Error",
            value: "Santa Claws application error",
            stacktrace: {
              frames: stacktrace?.frames?.flatMap(({ filename, lineno, colno }) => {
                const file = sourceUrl(filename);
                return file ? [{ filename: file, lineno, colno }] : [];
              }),
            },
          })),
        },
      };
    },
  });

  const startup = Sentry.startInactiveSpan({ name: startupName, op: "pageload" });
  window.addEventListener("load", () => startup.end(), { once: true });
}
