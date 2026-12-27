import "./instrument";
import { reactErrorHandler } from "@sentry/react";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { connect } from "./game/convex";
import "./styles.css";

const url = import.meta.env.VITE_CONVEX_URL;
const convex = url ? new ConvexReactClient(url) : null;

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
    {convex ? (
      <ConvexProvider client={convex}>
        <App connection={connect(convex)} />
      </ConvexProvider>
    ) : (
      <App />
    )}
  </StrictMode>,
);
