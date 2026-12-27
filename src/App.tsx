import { lazy, Suspense, useEffect, useLayoutEffect, useReducer, useState } from "react";
import { isFlatView } from "../shared/view";
import { useSoundSession } from "./sound";
import { Start } from "./game/Start";
import { usePile, type Connection } from "./game/convex";
import { chooseScene } from "./game/SceneLoader";
import { createSampleService } from "./game/service";
import { SoloRun } from "./game/solo";
import { useVoice, type CreateVoice } from "./game/useVoice";
import { createVoiceController } from "./voice";
import { voiceToken } from "./voice/token";

const SoundDemo = lazy(() => import("./sound/Demo"));
const ScreamOff = lazy(() => import("./game/ScreamOff"));
const SceneDemo = lazy(() => import("./scene/demo/SceneDemo"));
const VoiceDemo = lazy(() => import("./voice/Demo"));
const SoloGame = lazy(() => import("./game/SoloGame").then((m) => ({ default: m.SoloGame })));
const YellDemo = lazy(() => import("./game/YellDemo").then((m) => ({ default: m.YellDemo })));

type Play = { game: SoloRun; shared: boolean; setup: boolean };

export default function App({ connection }: { connection?: Connection }) {
  const [rooms, setRooms] = useState(() => new URLSearchParams(location.search).has("room"));
  const { nickname, live } = usePile(rooms ? undefined : connection);
  const [play, setPlay] = useState<Play>();
  const [, redraw] = useReducer((n) => n + 1, 0);
  const [Scene] = useState(() => chooseScene(location.search));
  const createVoice: CreateVoice = (handlers) =>
    createVoiceController(
      handlers,
      voiceToken(connection?.client, connection?.key ?? "", connection?.ready),
    );
  const game = play?.game;
  const voice = useVoice(createVoice, game?.turnId, {
    onEvent: (event) => game?.input(event, "voice"),
    onMeter: () => {},
  });

  useEffect(() => {
    if (!live || !connection || play || rooms || location.search.includes("demo=")) return;
    try {
      const resume = sessionStorage.getItem("santa-claws.resume");
      sessionStorage.removeItem("santa-claws.resume");
      const [navigation] = performance.getEntriesByType(
        "navigation",
      ) as PerformanceNavigationTiming[];
      if (resume && navigation?.type === "reload") {
        // Reload never reopens a mic. startTurn returns the outstanding turn atomically.
        setPlay({ game: new SoloRun(connection.service), shared: true, setup: false });
      }
    } catch {
      /* Manual start still resumes the server run. */
    }
  }, [connection, live, play, rooms]);

  useEffect(() => {
    if (!play?.shared || play.setup) return;
    const { game } = play;
    function remember() {
      if (game.summary) return;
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

  useEffect(() => {
    if (play?.setup && (voice.status === "ready" || voice.failed))
      setPlay({ ...play, setup: false });
  }, [play, voice.status, voice.failed]);

  function start(yell: boolean, practice = false) {
    if (yell) voice.start();
    else voice.stop();
    const service = !practice && live && connection?.service;
    setPlay({
      game: new SoloRun(service || createSampleService()),
      shared: !!service,
      setup: yell,
    });
  }

  function back() {
    game?.save();
    voice.stop();
    setPlay(undefined);
  }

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
      <Suspense fallback={<main role="status">Opening Scream-Off…</main>}>
        <ScreamOff
          connection={connection}
          Scene={Scene}
          createVoice={createVoice}
          back={() => setRooms(false)}
        />
      </Suspense>
    );
  if (play && !play.setup) {
    return (
      <Suspense fallback={<main role="status">Unwrapping…</main>}>
        <SoloGame
          back={back}
          game={play.game}
          Scene={Scene}
          live={shared}
          micOff={voice.failed}
          listening={voice.status !== "idle" && !voice.failed}
          practice={() => start(false, true)}
        />
      </Suspense>
    );
  }
  return (
    <Start
      connection={connection}
      nickname={nickname}
      live={live}
      dimensional={!!Scene}
      setup={!!play?.setup}
      voice={voice}
      start={start}
      rooms={() => setRooms(true)}
    />
  );
}
