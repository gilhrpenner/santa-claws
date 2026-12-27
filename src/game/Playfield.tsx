import { ErrorBoundary } from "@sentry/react";
import { Suspense, type ComponentType } from "react";
import type { GameSceneProps } from "../../shared/contract";
import { FlatScene } from "./FlatScene";

export function Playfield({
  Scene,
  getState,
  failed,
}: {
  Scene?: ComponentType<GameSceneProps>;
  getState: GameSceneProps["getState"];
  failed: () => void;
}) {
  const flat = <FlatScene getState={getState} />;
  return (
    <div className="playfield">
      {Scene ? (
        <ErrorBoundary fallback={flat} onError={failed}>
          <Suspense fallback={flat}>
            <Scene
              getState={getState}
              quality={
                window.matchMedia("(pointer: coarse), (max-width: 760px)").matches ? "low" : "high"
              }
            />
          </Suspense>
        </ErrorBoundary>
      ) : (
        flat
      )}
    </div>
  );
}
