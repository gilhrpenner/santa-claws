import { useQuery } from "convex/react";
import { lazy, Suspense, useState, type ComponentType } from "react";
import { api } from "../convex/_generated/api";
import type { GameSceneProps } from "../shared/contract";
import { isFlatView } from "../shared/view";
import type { CreateVoice } from "./game/useVoice";
import santa from "./santa.svg";

const VoiceDemo = lazy(() => import("./voice/Demo"));
const SoloGame = lazy(() => import("./game/SoloGame").then((m) => ({ default: m.SoloGame })));

const YellDemo = lazy(() => import("./game/YellDemo").then((m) => ({ default: m.YellDemo })));

function Connection() {
  const health = useQuery(api.health.check);
  return <span role="status">{health === "ok" ? "Connected" : "Connecting…"}</span>;
}

type Props = { hasConvex?: boolean; createVoice?: CreateVoice; Scene?: ComponentType<GameSceneProps> };

export default function App({ hasConvex = false, Scene, createVoice }: Props) {
  const [started, setStarted] = useState(false);
  const flat = isFlatView(window.location.search);

  const demo = new URLSearchParams(window.location.search).get("demo");
  if (demo === "voice") {
    return <Suspense fallback={null}><VoiceDemo /></Suspense>;
  }
  const yell = demo === "yell";
  if (started || yell)
    return (
      <Suspense fallback={<main role="status">Unwrapping…</main>}>
        {yell ? (
          <YellDemo createVoice={createVoice} />
        ) : (
          <SoloGame
            back={() => setStarted(false)}
            Scene={flat ? undefined : Scene}
            createVoice={createVoice}
          />
        )}
      </Suspense>
    );

  return (
    <main>
      <section className="machine" aria-labelledby="title">
        <img className="santa" alt="" src={santa} />
        <h1 id="title">Santa Claws</h1>
        <button type="button" autoFocus onClick={() => setStarted(true)}>
          Start <span className="play" aria-hidden="true" />
        </button>
        {Scene && <a href={flat ? "?" : "?view=flat"}>Switch to {flat ? "3D" : "2D"}</a>}
        <a href="?demo=yell">Yell test</a>
      </section>
      <footer>{hasConvex ? <Connection /> : "Local preview"}</footer>
    </main>
  );
}
