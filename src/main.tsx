import "./instrument";
import { reactErrorHandler } from "@sentry/react";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { restoreView } from "./game/account";
import { connect } from "./game/convex";
import "./styles.css";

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
  import.meta.env.VITE_SENTRY_DSN
    ? {
        onCaughtError: reactErrorHandler(),
        onUncaughtError: reactErrorHandler(),
        onRecoverableError: reactErrorHandler(),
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
