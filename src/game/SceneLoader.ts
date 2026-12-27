import { lazy, type ComponentType } from "react";
import type { GameSceneProps } from "../../shared/contract";
import { isFlatView } from "../../shared/view";

// Flip once the finished cabinet replaces the placeholder. ?view=3d previews it now.
const DEFAULT_3D = false;
const Scene = lazy<ComponentType<GameSceneProps>>(() => import("../scene/GameScene"));

export function chooseScene(search: string) {
  if (isFlatView(search) || (!DEFAULT_3D && new URLSearchParams(search).get("view") !== "3d"))
    return;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return Scene;
  } catch {
    return;
  }
}
