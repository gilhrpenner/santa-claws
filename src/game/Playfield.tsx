import { lazy, Suspense, type ComponentType } from "react";
import type { GameSceneProps } from "../../shared/contract";
import { Loading, sceneQuality, useClearArea, useSceneStatus, useShow } from "./Backdrop";
import type { HeardFeed } from "./heard";
import { HeardWords } from "./HeardWords";
import { useFramePace } from "./monitoring";

// Kept out of the main entry chunk so 3D visitors never download cannon-es up front.
const FlatScene = lazy(() => import("./FlatScene").then((m) => ({ default: m.FlatScene })));

/** The window onto the machine: the shared 3D view shows through it, or the flat one fills it. */
export function Playfield({
  Scene,
  getState,
  standIn,
  heard,
}: {
  Scene?: ComponentType<GameSceneProps>;
  getState: GameSceneProps["getState"];
  /** Play on the flat machine while the 3D one is being built, when the game cannot wait. */
  standIn?: boolean;
  heard: HeardFeed;
}) {
  const area = useClearArea();
  const { ready } = useSceneStatus();
  useShow(Scene && getState);
  // Frames drawn while the 3D machine is still being built say nothing about either view.
  useFramePace(standIn ? "room" : "solo", !Scene ? "flat" : ready ? sceneQuality() : undefined);
  return (
    <div className="playfield" ref={area}>
      {(!Scene || (standIn && !ready)) && (
        <Suspense>
          <FlatScene getState={getState} />
        </Suspense>
      )}
      {Scene && !standIn && <Loading />}
      <HeardWords feed={heard} />
    </div>
  );
}
