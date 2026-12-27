import * as Sentry from "@sentry/react";

const dsn = import.meta.env.VITE_SENTRY_DSN;

// Only local app source and hashed Vite assets belong in stack frames.
function sourceUrl(filename?: string) {
  if (!filename?.startsWith(location.origin + "/")) return;
  const path = filename.slice(location.origin.length).split(/[?#]/)[0];
  if (/^\/(assets|src|shared)\/[\w./-]+\.[jt]sx?$/.test(path)) return location.origin + path;
}

if (dsn) {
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
    defaultIntegrations: false,
    integrations: [Sentry.globalHandlersIntegration(), Sentry.dedupeIntegration()],
    tracesSampleRate: import.meta.env.DEV ? 1 : 0.1,
    tracePropagationTargets: [],
    beforeSendSpan: (span) => ({
      ...span,
      name: "Santa Claws startup",
      attributes: {},
      links: [],
    }),
    beforeSendLog: () => null,
    beforeSendMetric: () => null,
    beforeSend(event, hint) {
      // Errors can contain player speech. Only send code locations and error classes.
      hint.attachments = [];
      if (!event.exception?.values?.length) return null;
      return {
        type: undefined,
        event_id: event.event_id,
        timestamp: event.timestamp,
        level: event.level,
        platform: event.platform,
        environment: event.environment,
        release: event.release,
        debug_meta: {
          images: event.debug_meta?.images?.flatMap(({ code_file, debug_id }) => {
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

  const startup = Sentry.startInactiveSpan({ name: "Santa Claws startup", op: "pageload" });
  window.addEventListener("load", () => startup.end(), { once: true });
}
