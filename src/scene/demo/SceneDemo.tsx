import { useEffect, useMemo, useRef, useState } from "react";
import { RAIL_HALF_WIDTH, type Phase, type SceneQuality, type SceneState } from "../../../shared/contract";
import { SceneCanvas, type Probe } from "../GameScene";
import type { World } from "../world";
import { PHASES, Puppeteer, TOYS, toyPrize, type Script } from "./puppeteer";
import "./demo.css";

/** Frames drawn before the film starts, so the fade-in is over and a recording has settled. */
const FILM_DELAY = 150;

type Handle = {
  play: Puppeteer["play"];
  /** Fast-forwards a phase to an exact moment and holds it there, for repeatable screenshots. */
  hold: (what: Script, seconds: number) => void;
  pin: (pins: Partial<SceneState>) => void;
  /** Empties the machine and rains in the filling with this seed. */
  fill: (seed: number) => void;
  toy: (index: number) => void;
  speed: (value: number) => void;
  held: () => boolean;
  world: () => World | null;
  stats: () => { fps: number; calls: number; triangles: number; worst: number };
};
declare global {
  interface Window {
    sceneDemo?: Handle;
  }
}

/**
 * `?demo=scene`: every phase on made-up state. Add `&quality=low`, `&ui=0` or `&phase=coal`.
 * `&play=1` plays one good round of about 12 seconds without the panel, and stops on the prize.
 */
export default function SceneDemo() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [quality, setQuality] = useState<SceneQuality>(params.get("quality") === "low" ? "low" : "high");
  const film = params.get("play") === "1";
  const [playing, setPlaying] = useState<Script>("show");
  const [swing, setSwing] = useState<number | null>(null);
  const [trolley, setTrolley] = useState<number | null>(null);
  const puppet = useMemo(() => new Puppeteer(), []);
  // The film waits for its first smooth frames.
  const speed = useRef(film ? 0 : 1);
  const stopAt = useRef(Infinity);
  const world = useRef<World | null>(null);
  const meter = useRef<HTMLOutputElement>(null);
  const stats = useRef({ fps: 0, calls: 0, triangles: 0, worst: 0 });

  const play = (what: Script) => {
    puppet.play(what);
    setPlaying(what);
    setSwing(null);
    setTrolley(null);
  };

  useEffect(() => {
    const asked = params.get("phase") as Phase | null;
    if (film) puppet.play("play");
    else if (asked && PHASES.includes(asked)) {
      puppet.play(asked);
      setPlaying(asked);
    }
    window.sceneDemo = {
      play: (what) => {
        stopAt.current = Infinity;
        speed.current = 1;
        puppet.play(what);
      },
      hold: (what, seconds) => {
        puppet.play(what);
        stopAt.current = puppet.time + seconds;
        speed.current = 2.5;
      },
      pin: (pins) => {
        puppet.pins = { ...puppet.pins, ...pins };
      },
      fill: (seed) => {
        puppet.play("attract");
        puppet.state.pile = seed;
        stopAt.current = Infinity;
        speed.current = 1;
      },
      toy: (index) => {
        puppet.prizeIndex = index;
      },
      speed: (value) => {
        stopAt.current = Infinity;
        speed.current = value;
      },
      held: () => puppet.time >= stopAt.current,
      world: () => world.current,
      stats: () => stats.current,
    };
    return () => {
      delete window.sceneDemo;
    };
  }, [params, puppet, film]);

  const probe = useMemo<Probe>(() => {
    let last = performance.now();
    let frames = 0;
    let since = last;
    let worst = 0;
    let ready = 0;
    return {
      speed: () => speed.current,
      onFrame: (current, info) => {
        const now = performance.now();
        world.current = current;
        if (film && speed.current === 0 && now >= last && ++ready === FILM_DELAY) speed.current = 1;
        worst = Math.max(worst, now - last);
        last = now;
        frames++;
        if (now - since > 1000) {
          stats.current = {
            fps: Math.round((frames * 1000) / (now - since)),
            calls: info.calls,
            triangles: info.triangles,
            worst: Math.round(worst),
          };
          if (meter.current) meter.current.value = `${stats.current.fps} fps`;
          frames = 0;
          since = now;
          worst = 0;
        }
      },
    };
  }, [film]);

  const getState = useMemo(() => {
    let last = performance.now();
    return () => {
      const now = performance.now();
      if (puppet.time >= stopAt.current) speed.current = 0;
      puppet.step(((now - last) / 1000) * speed.current);
      last = now;
      return puppet.state;
    };
  }, [puppet]);

  return (
    <div className="scene-demo">
      <SceneCanvas getState={getState} quality={quality} probe={probe} />
      {!film && params.get("ui") !== "0" && (
        <form className="scene-demo-panel" aria-label="Scene demo" onSubmit={(event) => event.preventDefault()}>
          <div className="scene-demo-phases">
            {(["play", "show", ...PHASES] as const).map((phase) => (
              <button key={phase} type="button" aria-pressed={playing === phase} onClick={() => play(phase)}>
                {phase}
              </button>
            ))}
          </div>
          <label>
            Swing
            <input
              type="range" min={-1} max={1} step={0.01} value={swing ?? 0}
              onChange={(event) => {
                const value = event.target.valueAsNumber;
                setSwing(value);
                puppet.lean(value);
              }}
            />
          </label>
          <label>
            Trolley
            <input
              type="range" min={-RAIL_HALF_WIDTH} max={RAIL_HALF_WIDTH} step={0.05} value={trolley ?? 0}
              onChange={(event) => {
                const value = event.target.valueAsNumber;
                setTrolley(value);
                puppet.slide(value);
              }}
            />
          </label>
          <label>
            Toy
            <select
              onChange={(event) => {
                const index = Number(event.target.value);
                puppet.prizeIndex = index;
                puppet.pins.prize = toyPrize(index);
              }}
            >
              {TOYS.map((toy, index) => <option key={toy} value={index}>{toy}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => setQuality(quality === "high" ? "low" : "high")}>
            {quality} quality
          </button>
          <output ref={meter} />
        </form>
      )}
    </div>
  );
}
