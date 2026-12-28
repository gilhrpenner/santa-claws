import {
  Component,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import type { GameSceneProps, SceneQuality } from "../../shared/contract";
import { captureEarlyError } from "../earlyErrors";
import { attractState } from "../scene/idle";
import { sceneStatus, view } from "../scene/view";
import { machineZoom } from "./machineZoom";
import "./night.css";

export const useSceneStatus = () => useSyncExternalStore(sceneStatus.subscribe, sceneStatus.get);
export const useSceneFailed = () =>
  useSyncExternalStore(sceneStatus.subscribe, () => sceneStatus.get().failed);

class SceneErrorBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    captureEarlyError(error);
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

let quality: SceneQuality | undefined;
/** Decided once per page, so whoever asks gets what is on screen. */
export const sceneQuality = () =>
  (quality ??= (window as { __scSoftware?: boolean }).__scSoftware || window.matchMedia("(pointer: coarse), (max-width: 760px)").matches ? "low" : "high");

/**
 * The one 3D machine behind every screen. It is built while the start screen is up and never
 * goes away, so pressing play is instant and no screen has to build it again.
 */
export function Backdrop({ Scene }: { Scene: ComponentType<GameSceneProps> }) {
  return (
    <div className="backdrop" aria-hidden="true">
      <SceneErrorBoundary onError={() => sceneStatus.set({ failed: true, ready: false })}>
        <Suspense>
          <Scene getState={currentState} quality={sceneQuality()} />
        </Suspense>
      </SceneErrorBoundary>
    </div>
  );
}

const currentState = () => view.getState();

/** Points the 3D view at a game for as long as the caller is on screen. */
export function useShow(getState: GameSceneProps["getState"] | undefined) {
  useLayoutEffect(() => {
    if (!getState) return;
    view.getState = getState;
    return () => {
      if (view.getState === getState) view.getState = attractState;
    };
  }, [getState]);
}

/** Marks the element whose box is free of panels. The camera frames the machine inside it. */
export function useClearArea() {
  const area = useRef<HTMLDivElement>(null);
  function measure() {
    const box = area.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    view.clear = {
      left: box.left / window.innerWidth,
      right: box.right / window.innerWidth,
      top: box.top / window.innerHeight,
      bottom: box.bottom / window.innerHeight,
    };
  }
  // Panels come and go with a render; the observer catches everything else.
  useLayoutEffect(measure);
  useEffect(() => {
    if (!area.current) return;
    const observer = new ResizeObserver(measure);
    observer.observe(area.current);
    observer.observe(document.documentElement);
    const unbind = machineZoom(area.current);
    return () => {
      unbind();
      observer.disconnect();
    };
  }, []);
  return area;
}

/** Shown while the machine is being built. Only transforms move, so it stays smooth meanwhile. */
export function Loading({ children }: { children?: string }) {
  const { built, ready } = useSceneStatus();
  if (ready) return;
  return (
    <div className="loading" role="status">
      <span className="loading-cane">
        <i style={built ? { transform: `scaleX(${built})` } : undefined} />
      </span>
      {children ?? (built < 0.35 ? "Building the machine…" : built < 0.85 ? "Loading Santa…" : "Polishing the claw…")}
    </div>
  );
}
