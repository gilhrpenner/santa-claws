import { Announcer } from "./Announcer";
import { COUNTDOWN_MS, loadClip } from "../sound/announcer";
import { PrizeSource } from "./PrizeSource";
import { MuteButton, useGameSound } from "../sound";
import { useEffect, useEffectEvent, useRef, type ComponentType } from "react";
import type { GameSceneProps } from "../../shared/contract";
import { cash } from "./money";
import { useSceneStatus } from "./Backdrop";
import { Playfield } from "./Playfield";
import { Controls } from "./Controls";
import type { useVoice } from "./useVoice";
import { MicPrompt } from "./MicPrompt";
import type { SoloRun } from "./solo";
import { Feed } from "./Community";
import type { Connection, Live } from "./convex";
import { RARE_CENTS } from "../../shared/jackpot";
import { SaveLatest } from "./SaveHaul";
import { PotSign, useJackpot } from "./Jackpot";
import "./game.css";

type Props = {
  /** Absent on the practice machine, which has no global jackpot. */
  connection?: Connection;
  back: () => void;
  Scene?: ComponentType<GameSceneProps>;
  game: SoloRun;
  live?: Live;
  practice: () => void;
  /** Set while the announcer still has to introduce the first round. Ends the introduction. */
  introduced?: () => void;
  voice: ReturnType<typeof useVoice>;
};

export function SoloGame({ connection, back, Scene, game, live, practice, introduced, voice }: Props) {
  // Santa's turn waits for his machine, so nobody loses seconds to a loading screen.
  const { ready } = useSceneStatus();
  const waiting = !!Scene && !ready;
  // Nor to the announcer. Without a turn the mic hears nothing either, so he can name the commands.
  const intro = !!introduced;
  const elapsed = useIntro(intro && !waiting, () => introduced?.());

  useEffect(() => {
    if (waiting || intro) return;
    let frame: number;
    function play() {
      game.frame();
      frame = requestAnimationFrame(play);
    }
    play();
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [game, waiting, intro]);

  const { phase, getState, offer, summary, busy, retry } = game;
  // No music under the announcer, nor for the moment before the first turn arrives.
  const opened = useRef(!intro);
  useGameSound("voice", () => {
    if (game.turnId) opened.current = true;
    if (intro || !opened.current) return;
    return {
      state: getState(),
      turn: game.turnId,
      seconds: game.seconds,
      summary: game.summary,
      miss: game.risk ? false : undefined,
    };
  });
  const { prize } = getState();
  const jackpot = useJackpot(connection);
  // A rare card won on a try always takes the pot, so the newest one we took is this one.
  const pot =
    game.risk && prize && prize.cents >= RARE_CENTS
      ? jackpot?.rares.find((win) => win.mine && win.pot !== null)?.pot
      : null;
  const message = {
    aiming: "",
    risking: "",
    plunging: "",
    grabbing: "",
    lifting: "",
    carrying: "",
    dropping: "",
    unwrapping:
      game.risk && game.opened && prize
        ? "Jackpot! " + prize.name.replace(/^Sample · /, "") + " · " + cash(prize.cents)
        : game.opened ? "" : "Opening capsule…",
    slipped: game.risk ? "" : getState().targetSlot === null ? "Missed!" : "Slipped!",
    coal: "Jackpot missed!",
    snatched: "Snatched! Cane refunded",
    deciding: "",
    attract: "",
  }[phase];

  return (
    <main className={"arcade" + (Scene ? " dimensional" : "")} data-phase={phase}>
      <header className="scoreboard">
        <button type="button" onClick={back} aria-label="Back to start" className="back">
          ‹
        </button>
        <span className="score">
          <small>Canes</small>
          <span>
            <svg width="18" height="24" viewBox="0 0 22 28" aria-hidden="true">
              <path
                d="M3 8 Q5-2 15 4 Q20 7 15 14 L8 26"
                stroke="#fff9e9"
                strokeWidth="6"
                fill="none"
              />
              <path
                d="M3 8 Q5-2 15 4 Q20 7 15 14 L8 26"
                stroke="#ff5355"
                strokeWidth="6"
                strokeDasharray="4 4"
                fill="none"
              />
            </svg>
            {game.canes}
          </span>
        </span>
        <span
          className={"time" + (game.active && game.seconds <= 5 ? " hurry" : "")}
          aria-label="Time left"
        >
          {game.active ? game.seconds + "s" : "★"}
        </span>
        <span className="score">
          <small>Haul</small>
          {cash(game.haul)}
        </span>
        <MuteButton />
      </header>
      <Playfield Scene={Scene} getState={getState} heard={voice.feed} />
      {intro && (
        <>
          <Announcer
            read={() => {
              const at = elapsed();
              return at === null ? null : { clip: "intro", at };
            }}
          />
          <button type="button" className="skip-intro" onClick={introduced}>
            Skip
          </button>
        </>
      )}
      <PotSign jackpot={jackpot} hold={!game.opened && (game.inFlight || phase === "unwrapping")} />
      <div className="dock">
        <div role="status" className="notice">
          {message}
          {pot && game.opened && (
            <span className="pot-won">You won the global jackpot! Bonus +{cash(pot)}</span>
          )}
        </div>
        <Feed live={live} hold={!game.opened && (game.inFlight || phase === "unwrapping")} />
        {(game.active || game.inFlight) && (
          <Controls
            key={game.turnId}
            input={game.input}
            locked={game.inFlight}
            skip={game.canSkip ? game.skip : undefined}
            getState={getState}
            hint={game.risk ? "Jackpot · One chance to grab the capsule" : undefined}
          />
        )}
      </div>
      {retry ? (
        <div className="veil">
          <section className="reward">
            <h2>Lost connection</h2>
            <button autoFocus onClick={retry}>
              Retry
            </button>
            <button onClick={practice}>Practice machine</button>
          </section>
        </div>
      ) : summary ? (
        <div className="veil">
          <section className="reward" role="dialog" aria-labelledby="summary">
            <span className="kicker">Run complete</span>
            <h2 id="summary">Your haul</h2>
            <strong>{cash(game.haul)}</strong>
            <p>
              {game.prizes.length} {game.prizes.length === 1 ? "card" : "cards"} collected
            </p>
            <button autoFocus onClick={game.start}>
              One more go
            </button>
            {connection && <SaveLatest connection={connection} />}
          </section>
        </div>
      ) : (
        phase === "deciding" &&
        prize && (
          <div className="veil">
            <section
              className="reward card-choice"
              role="dialog"
              aria-labelledby="prize"
              onKeyDown={(e) => {
                if (e.key === "ArrowRight")
                  e.currentTarget.querySelector<HTMLButtonElement>(".feed")?.focus();
                if (e.key === "ArrowLeft") e.currentTarget.querySelector("button")?.focus();
              }}
            >
              <PrizeSource prize={prize} sample={!live || live.sample} />
              <h2 id="prize">{prize.name.replace(/^Sample · /, "")}</h2>
              <strong>{cash(prize.cents)}</strong>
              <button autoFocus disabled={busy} onClick={game.keep}>
                Keep it
              </button>
              {offer && (
                <>
                  <div className="or">or</div>
                  <button className="feed" disabled={busy} onClick={game.feed}>
                    Try for jackpot
                  </button>
                  <p>
                    8s to win {cash(offer.min)}–{cash(offer.max)}
                    {jackpot && offer.min >= RARE_CENTS && (
                      <>
                        <br />
                        <b>Plus the {cash(jackpot.pot)} global jackpot</b>
                      </>
                    )}
                    <br />
                    Miss and lose this card
                  </p>
                </>
              )}
              {voice.ready ? (
                <p>Say or tap {offer ? "your choice" : "“Keep it”"}</p>
              ) : (
                <div>
                  <MicPrompt voice={voice} onStart={() => voice.start(false)} />
                </div>
              )}
            </section>
          </div>
        )
      )}
    </main>
  );
}

/** Enough for the recording to arrive on a slow connection. The countdown never needs it. */
const VOICE_WAIT_MS = 1200;

/** Runs the introduction's clock once `on`. Returns how far it is, or null before it starts. */
function useIntro(on: boolean, finish: () => void) {
  const start = useRef<number>(undefined);
  const done = useEffectEvent(finish);
  useEffect(() => {
    if (!on) return;
    let ended = false;
    let timer: ReturnType<typeof setTimeout>;
    function begin() {
      if (ended || start.current !== undefined) return;
      clearTimeout(timer);
      start.current = performance.now();
      timer = setTimeout(() => done(), COUNTDOWN_MS);
    }
    timer = setTimeout(begin, VOICE_WAIT_MS);
    void loadClip("intro").then(begin);
    return () => {
      ended = true;
      clearTimeout(timer);
      start.current = undefined;
    };
  }, [on]);
  return () => (start.current === undefined ? null : performance.now() - start.current);
}
