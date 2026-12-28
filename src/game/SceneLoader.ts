import { createElement, useEffect, useState, type ComponentType } from "react";
import type { GameSceneProps } from "../../shared/contract";
import { isFlatView } from "../../shared/view";
import { warmSculptures } from "../scene/kit/sculptStore";
import { preloadModel } from "../scene/model";
import { sceneStatus } from "../scene/view";
import { sceneQuality } from "./Backdrop";

// ?view=flat always opts out; devices without WebGL 2 fall back to flat.
const DEFAULT_3D = true;
const openScene = () => import("../scene/GameScene");

/** `lazy` would add 300 ms: React holds back whatever replaces a Suspense fallback that long. */
function Scene(props: GameSceneProps) {
  const [loaded, setLoaded] = useState<{ View?: ComponentType<GameSceneProps>; error?: unknown }>({});
  useEffect(() => {
    let here = true;
    openScene().then(
      ({ default: View }) => here && setLoaded({ View }),
      (error: unknown) => here && setLoaded({ error }),
    );
    return () => {
      here = false;
    };
  }, []);
  if ("error" in loaded) throw loaded.error;
  return loaded.View ? createElement(loaded.View, props) : null;
}

let ahead = false;
/** The scene, its finish, sculptures and Santa run together instead of each waiting for the last. */
function loadAhead() {
  if (ahead) return;
  ahead = true;
  const quality = sceneQuality();
  sceneStatus.set({ built: 0.05 });
  preloadModel("Santa");
  void warmSculptures(quality);
  // Whoever renders the scene handles a failure.
  void openScene().catch(() => {});
  if (quality === "high") void import("../scene/Finish").catch(() => {});
}

export function chooseScene(search: string) {
  if (isFlatView(search) || (!DEFAULT_3D && new URLSearchParams(search).get("view") !== "3d"))
    return;
  try {
    // Reuse the inline head probe when available so we don't spin up a second throwaway context.
    if (!(window as { __scWebgl2?: boolean }).__scWebgl2) {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) return;
      // Software WebGL can spend seconds on each multisampled frame.
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      if (info && /swiftshader|llvmpipe|softpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) {
        (window as { __scSoftware?: boolean }).__scSoftware = true;
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    if (!new URLSearchParams(search).has("demo")) loadAhead();
    return Scene;
  } catch {
    return;
  }
}
