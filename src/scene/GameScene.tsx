import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState, type ComponentType } from "react";
import {
  HalfFloatType, NeutralToneMapping, PCFShadowMap, WebGLRenderTarget,
  type PerspectiveCamera, type Scene, type WebGLRenderer,
} from "three";
import type { GameSceneProps } from "../../shared/contract";
import { keepMade, warmSculptures } from "./kit/keep";
import { warmSanta } from "./parts/santa";
import { sceneStatus } from "./view";
import { record } from "../telemetry";
import { World } from "./world";

/** The finishing passes once they have loaded. Not `lazy`, which adds 300 ms (see SceneLoader). */
function useFinish(wanted: boolean) {
  const [loaded, setLoaded] = useState<{ Finish: ComponentType }>();
  useEffect(() => {
    if (!wanted) return;
    let here = true;
    void import("./Finish")
      // The picture still works without the extra polish, so a failed download is not an error.
      .catch(() => ({ default: () => null }))
      .then(({ default: Finish }) => here && setLoaded({ Finish }));
    return () => {
      here = false;
    };
  }, [wanted]);
  return loaded?.Finish;
}

const SHARPNESS = [1.4, 1, 0.8];

export type Probe = {
  /** Called after each frame, so the demo can read timings without the game paying for them. */
  onFrame?: (world: World, info: { calls: number; triangles: number }) => void;
  /** Multiplies time; 0 freezes the picture. */
  speed?: () => number;
};

/**
 * Hands every shader to the graphics driver at once, which builds them side by side while Santa
 * downloads. Otherwise the first frame waits for each in turn.
 */
function compileAhead(gl: WebGLRenderer, world: World, scene: Scene, camera: PerspectiveCamera) {
  // The finishing passes draw the scene into a texture. That takes different shaders.
  const target = world.quality === "high" ? new WebGLRenderTarget(1, 1, { type: HalfFloatType }) : null;
  gl.setRenderTarget(target);
  gl.compile(world.root, camera, scene);
  gl.setRenderTarget(null);
  target?.dispose();
}

function Diorama({ getState, quality, probe }: GameSceneProps & { probe?: Probe }) {
  const gl = useThree((three) => three.gl);
  const scene = useThree((three) => three.scene);
  const camera = useThree((three) => three.camera) as PerspectiveCamera;
  const setDpr = useThree((three) => three.setDpr);
  // Built in an effect, so every world that is made is also freed.
  const [world, setWorld] = useState<World | null>(null);
  const [broken, setBroken] = useState<{ error: unknown }>();
  useEffect(() => {
    let here = true;
    let built: World | undefined;
    let saving: number | undefined;
    warmSculptures(quality)
      .then(async () => {
        if (!here) return;
        built = new World(gl, scene, quality);
        // If Santa has already finished parsing, attach it before compileAhead so its shaders
        // compile in parallel with the rest of the world instead of stalling on arrival.
        await Promise.race([built.santa.loaded, Promise.resolve()]);
        if (!here) return;
        compileAhead(gl, built, scene, camera);
        sceneStatus.set({ built: 0.35 });
        setWorld(built);
        saving = window.setTimeout(() => void keepMade(quality), 3000);
      })
      .catch((error: unknown) => here && setBroken({ error }));
    return () => {
      here = false;
      clearTimeout(saving);
      sceneStatus.set({ ready: false, built: 0 });
      built?.dispose();
    };
  }, [gl, scene, camera, quality]);
  // The page's error boundary switches to the flat machine.
  if (broken) throw broken.error;

  // Slower machines trade sharpness for a steady picture.
  const pace = useRef({ frames: 0, time: 0, step: 0 });
  const keepUp = (delta: number) => {
    const p = pace.current;
    if (delta > 0.25) return;
    p.frames++;
    p.time += delta;
    if (p.time < 2.5) return;
    const slow = p.frames / p.time < 48;
    if (slow && p.step < SHARPNESS.length) setDpr(Math.min(window.devicePixelRatio, SHARPNESS[p.step++]!));
    p.frames = 0;
    p.time = 0;
  };

  useFrame((_, delta) => {
    if (!world) return;
    if (world.santa.failed) {
      if (!sceneStatus.get().failed) sceneStatus.set({ failed: true, ready: false });
      return;
    }
    keepUp(delta);
    // Totals cover the whole previous frame, including shadows and finishing passes.
    probe?.onFrame?.(world, gl.info.render);
    if (probe) {
      gl.info.autoReset = false;
      gl.info.reset();
    }
    world.update(getState(), delta * (probe?.speed?.() ?? 1), camera);
    const ready = world.warming === 0;
    gl.domElement.style.opacity = ready ? "1" : "0";
    if (ready && !sceneStatus.get().ready && !probe) {
      // The first visible frame is drawn after useFrame. Sample on the next paint opportunity.
      requestAnimationFrame(() => {
        if (gl.domElement.isConnected && sceneStatus.get().ready && !document.hidden)
          record("render.scene_ready", performance.now(), { renderer: quality });
      });
    }
    const built = world.santa.ready ? 1 - world.warming * 0.05 : 0.35 + 0.45 * world.santa.downloaded;
    if (built !== sceneStatus.get().built || ready !== sceneStatus.get().ready)
      sceneStatus.set({ ready, built });
  });
  return world && <primitive object={world.root} />;
}

export function SceneCanvas({ getState, quality, probe }: GameSceneProps & { probe?: Probe }) {
  const fine = quality === "high";
  const Finish = useFinish(fine);
  useEffect(() => {
    warmSanta();
  }, []);
  return (
    <Canvas
      key={quality}
      shadows={{ type: PCFShadowMap }}
      dpr={fine ? [1, 2] : [1, 1.5]}
      gl={{ antialias: !fine, powerPreference: "high-performance", stencil: false, toneMapping: NeutralToneMapping }}
      camera={{ position: [0, 8, 40], fov: 26 }}
      onCreated={({ gl }) => {
        // Reading the compiler's log waits for every shader.
        gl.debug.checkShaderErrors = import.meta.env.DEV;
        sceneStatus.set({ built: 0.2 });
        // Fades in once every shader is ready.
        Object.assign(gl.domElement.style, { opacity: "0", transition: "opacity 0.15s" });
      }}
    >
      {/* Together, because the finishing passes change how every shader is compiled. */}
      {(!fine || Finish) && (
        <>
          <Diorama getState={getState} quality={quality} probe={probe} />
          {fine && Finish && <Finish />}
        </>
      )}
    </Canvas>
  );
}

export default function GameScene({ getState, quality }: GameSceneProps) {
  return <SceneCanvas getState={getState} quality={quality} />;
}
