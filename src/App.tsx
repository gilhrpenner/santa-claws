import { ErrorBoundary } from "@sentry/react";
import { useQuery } from "convex/react";
import { lazy, Suspense, useState } from "react";
import { api } from "../convex/_generated/api";
import { isFlatView } from "../shared/view";
import santa from "./santa.svg";
import gift from "./gift.svg";

const GameScene = lazy(() => import("./scene/GameScene"));
const VoiceDemo = lazy(() => import("./voice/Demo"));

function Connection() {
  const health = useQuery(api.health.check);
  return <span role="status">{health === "ok" ? "Connected" : "Connecting…"}</span>;
}

function FlatScene() {
  return <img className="gift" src={gift} alt="A red present with a gold ribbon" />;
}

export default function App({ hasConvex = false }: { hasConvex?: boolean }) {
  const [started, setStarted] = useState(false);
  const flat = isFlatView(window.location.search);

  if (new URLSearchParams(window.location.search).get("demo") === "voice") {
    return <Suspense fallback={null}><VoiceDemo /></Suspense>;
  }

  return (
    <main>
      <section className="machine" aria-labelledby="title">
        {started ? (
          <div className="scene" role="img" aria-label={flat ? "2D preview" : "3D preview"}>
            {flat ? (
              <FlatScene />
            ) : (
              <ErrorBoundary fallback={<FlatScene />}>
                <Suspense fallback={<span role="status">Unwrapping…</span>}>
                  <GameScene />
                </Suspense>
              </ErrorBoundary>
            )}
          </div>
        ) : (
          <img className="santa" alt="" src={santa} />
        )}
        <h1 id="title">Santa Claws</h1>
        <button type="button" onClick={() => setStarted(!started)}>
          {started ? "Back" : "Start"}
          {!started && <span className="play" aria-hidden="true" />}
        </button>
        <a href={flat ? "?" : "?view=flat"}>Switch to {flat ? "3D" : "2D"}</a>
      </section>
      <footer>{hasConvex ? <Connection /> : "Local preview"}</footer>
    </main>
  );
}
