import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ComponentType,
} from "react";
import type { GameSceneProps } from "../shared/contract";
import { isFlatView } from "../shared/view";
import { Backdrop, useSceneFailed } from "./game/Backdrop";
import { SoloGame } from "./game/SoloGame";
import { Start } from "./game/Start";
import { pendingHaul } from "./game/account";
import { usePile, type Connection } from "./game/convex";
import { SaveReturn } from "./game/SaveHaul";
import { countGrabs } from "./game/monitoring";
import { chooseScene } from "./game/SceneLoader";
import { createSampleService, type SoloService } from "./game/service";
import { SoloRun } from "./game/solo";
import { useVoice, type CreateVoice } from "./game/useVoice";
import { machine } from "./scene/idle";
import { sceneStatus } from "./scene/view";
import { useSoundSession } from "./sound";
import { preloadAnnouncer } from "./sound/announcer";
import { sound } from "./sound/session";
import { createVoiceController } from "./voice";
import { voiceToken } from "./voice/token";

const openScreamOff = () => import("./game/ScreamOff");
const ScreamOff = lazy(openScreamOff);
const SoundDemo = lazy(() => import("./sound/Demo"));
const SceneDemo = lazy(() => import("./scene/demo/SceneDemo"));
const VoiceDemo = lazy(() => import("./voice/Demo"));
const YellDemo = lazy(() => import("./game/YellDemo").then((m) => ({ default: m.YellDemo })));

/** The announcer introduces a new run once its warm-up is over, and never a turn in progress. */
type Play = { game: SoloRun; shared: boolean; intro?: "after warm-up" | "now" };

/** How long until most of a new filling has come to rest. */
const REFILL_MS = 3400;

/** A run on the machine that is already on screen. */
function newRun(service: SoloService) {
  const game = new SoloRun(countGrabs(service), undefined, machine.pile);
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) game.refillMs = REFILL_MS;
  return game;
}

/** The 3D machine stays put behind whichever page is up. Pages get no Scene if it ever fails. */
export default function App({ connection }: { connection?: Connection }) {
  const [Scene] = useState(() => chooseScene(location.search));
  const failed = useSceneFailed();
  const demo = new URLSearchParams(location.search).get("demo");
  useSoundSession(demo);
  if (demo === "sound")
    return (
      <Suspense>
        <SoundDemo />
      </Suspense>
    );
  if (demo === "scene" && !isFlatView(location.search))
    return (
      <Suspense>
        <SceneDemo />
      </Suspense>
    );
  const Live = failed || isDrill(demo) ? undefined : Scene;
  return (
    <>
      {Live && <Backdrop Scene={Live} />}
      <Pages connection={connection} demo={demo} Scene={Live} />
    </>
  );
}

const isDrill = (demo: string | null) => demo === "voice" || demo === "yell";

type PagesProps = {
  connection?: Connection;
  demo: string | null;
  Scene?: ComponentType<GameSceneProps>;
};

function Pages({ connection, demo, Scene }: PagesProps) {
  const [rooms, setRooms] = useState(() => new URLSearchParams(location.search).has("room"));
  const { live } = usePile(rooms ? undefined : connection);
  const [play, setPlay] = useState<Play>();
  // The server keeps a turn that somebody left. Its clock is running.
  const leftOpen = useRef(false);
  const [saving, setSaving] = useState(pendingHaul);
  const [, redraw] = useReducer((n) => n + 1, 0);
  const createVoice: CreateVoice = (handlers) =>
    createVoiceController(
      handlers,
      voiceToken(connection?.client, connection?.key ?? "", connection?.ready),
      { spill: sound.spill },
    );
  const game = play?.game;
  const voice = useVoice(createVoice, game?.turnId, {
    onEvent: (event) => game?.input(event, "voice"),
    onDecision: game?.phase === "deciding" && !game.busy && !game.retry ? game.choose : undefined,
    onMeter: () => {},
  }, true, "solo");

  // Ready once the 3D backdrop is up (or immediately in flat view), so Claw Rush opens at once
  // without competing for startup bandwidth.
  useEffect(() => {
    const preload = () => void openScreamOff().catch(() => {});
    if (!Scene || sceneStatus.get().ready) {
      preload();
      return;
    }
    const stop = sceneStatus.subscribe(() => {
      if (!sceneStatus.get().ready && !sceneStatus.get().failed) return;
      stop();
      preload();
    });
    return stop;
  }, [Scene]);

  useEffect(() => {
    if (!live || !connection || play || rooms || location.search.includes("demo=")) return;
    try {
      const resume = sessionStorage.getItem("santa-claws.resume");
      sessionStorage.removeItem("santa-claws.resume");
      const [navigation] = performance.getEntriesByType(
        "navigation",
      ) as PerformanceNavigationTiming[];
      if (resume && navigation?.type === "reload") {
        // Resume only after a fresh gesture opens the mic.
        setPlay({ game: newRun(connection.service), shared: true });
      }
    } catch {
      /* Manual start still resumes the server run. */
    }
  }, [connection, live, play, rooms]);

  useEffect(() => {
    if (!play?.shared) return;
    const { game } = play;
    function remember() {
      if (game.summary || (game.phase === "attract" && !game.busy)) return;
      game.save();
      try {
        sessionStorage.setItem("santa-claws.resume", "1");
      } catch {
        /* Storage blocked. */
      }
    }
    window.addEventListener("pagehide", remember);
    return () => window.removeEventListener("pagehide", remember);
  }, [play]);

  const shared = play?.shared ? (live ?? undefined) : undefined;
  useLayoutEffect(() => {
    if (game) game.filled = shared?.filled;
  }, [game, shared]);

  useEffect(() => {
    if (!game) return;
    game.onChange = redraw;
    return () => {
      game.onChange = undefined;
    };
  }, [game]);

  function start() {
    voice.start();
    preloadAnnouncer();
    const service = live && connection?.service;
    setPlay({
      game: newRun(service || createSampleService()),
      shared: !!service,
      intro: service && leftOpen.current ? undefined : "after warm-up",
    });
    leftOpen.current = false;
  }

  function endWarmUp() {
    voice.endWarmUp();
    setPlay((now) => (now?.intro ? { ...now, intro: "now" } : now));
  }

  function introduced() {
    setPlay((now) => now && { ...now, intro: undefined });
  }

  function back() {
    game?.save();
    leftOpen.current = !!play?.shared && !!game && !game.summary && game.phase !== "attract";
    if (game) machine.pile = game.pile;
    voice.stop();
    setPlay(undefined);
  }

  if (demo === "voice")
    return (
      <Suspense>
        <VoiceDemo connection={connection} />
      </Suspense>
    );
  if (demo === "yell")
    return (
      <Suspense>
        <YellDemo createVoice={createVoice} />
      </Suspense>
    );
  if (rooms)
    return (
      <Suspense
        fallback={
          <main className={Scene && "dimensional"} role="status">
            Opening Claw Rush…
          </main>
        }
      >
        <ScreamOff
          connection={connection}
          Scene={Scene}
          createVoice={createVoice}
          back={() => setRooms(false)}
        />
      </Suspense>
    );
  if (play && (voice.ready || game?.phase === "deciding")) {
    return (
      <SoloGame
        connection={play.shared ? connection : undefined}
        back={back}
        game={play.game}
        Scene={Scene}
        live={shared}
        voice={voice}
        introduced={play.intro === "now" ? introduced : undefined}
        practice={() => setPlay({ game: newRun(createSampleService()), shared: false })}
      />
    );
  }
  return (
    <>
      <Start
        connection={connection}
        live={live}
        dimensional={!!Scene}
        setup={!!play}
        voice={{ ...voice, endWarmUp }}
        start={start}
        back={back}
        rooms={() => setRooms(true)}
      />
      {connection && saving && !play && (
        <SaveReturn connection={connection} run={saving} close={() => setSaving(null)} />
      )}
    </>
  );
}
