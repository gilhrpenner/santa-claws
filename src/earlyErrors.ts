/**
 * Lightweight early error capture so @sentry/react can load asynchronously without dropping
 * startup crashes or leaking raw error text (every queued error goes through Sentry's beforeSend).
 */
const MAX_QUEUED = 16;
const queued: unknown[] = [];
let sink: ((error: unknown) => void) | null = null;
let installed = false;
let closed = false;

function push(error: unknown) {
  if (sink) {
    sink(error);
    return;
  }
  if (!closed && queued.length < MAX_QUEUED) queued.push(error);
}

function onWindowError(event: ErrorEvent) {
  push(event.error ?? new Error(event.message || "Error"));
}

function onRejection(event: PromiseRejectionEvent) {
  push(event.reason instanceof Error ? event.reason : new Error("Unhandled rejection"));
}

export function installEarlyCapture() {
  if (installed || closed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", onWindowError);
  window.addEventListener("unhandledrejection", onRejection);
}

/** Called by React root error handlers and ErrorBoundary. */
export function captureEarlyError(error: unknown) {
  push(error);
}

/** Hands control to Sentry (or drops the queue when monitoring is off). */
export function drainEarlyCapture(next: ((error: unknown) => void) | null) {
  if (installed && typeof window !== "undefined") {
    window.removeEventListener("error", onWindowError);
    window.removeEventListener("unhandledrejection", onRejection);
    installed = false;
  }
  sink = next;
  closed = !next;
  const items = queued.splice(0);
  if (next) for (const error of items) next(error);
}
