import { ConvexProvider, ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { captureEarlyError, drainEarlyCapture, installEarlyCapture } from "./earlyErrors";
import { restoreView } from "./game/account";
import { connect } from "./game/convex";
import { setMetricSink } from "./telemetry";
import "./styles.css";

const sentryWanted = !!(import.meta.env.VITE_SENTRY_DSN || import.meta.env.DEV);
if (sentryWanted) {
  installEarlyCapture();
  // Load @sentry/react in its own async chunk so it never blocks first render or 3D startup.
  void import("./instrument").catch(() => {
    drainEarlyCapture(null);
    setMetricSink(null);
  });
} else {
  setMetricSink(null);
}

restoreView();

const url = import.meta.env.VITE_CONVEX_URL;
function onlineGame() {
  if (!url || typeof WebSocket !== "function") return null;
  const client = new ConvexReactClient(url);
  try {
    return { client, connection: connect(client) };
  } catch (error) {
    // A browser or extension can block construction of the first socket.
    if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
    void client.close().catch(() => {});
    return null;
  }
}
const online = onlineGame();

const root = createRoot(
  document.getElementById("root")!,
  sentryWanted
    ? {
        onCaughtError: captureEarlyError,
        onUncaughtError: captureEarlyError,
        onRecoverableError: captureEarlyError,
      }
    : undefined,
);

root.render(
  <StrictMode>
    {online ? (
      <ConvexProvider client={online.client}>
        <App connection={online.connection} />
      </ConvexProvider>
    ) : (
      <App />
    )}
  </StrictMode>,
);
