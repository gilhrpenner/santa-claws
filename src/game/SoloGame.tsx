import { ErrorBoundary } from "@sentry/react";
import { Suspense, useEffect, useState, type ComponentType } from "react";
import type { GameSceneProps } from "../../shared/contract";
import { FlatScene } from "./FlatScene";
import { Controls } from "./Controls";
import type { SoloRun } from "./solo";
import { Feed } from "./Community";
import type { Live } from "./convex";
import "./game.css";

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
});
const cash = (cents: number) => dollars.format(cents / 100);

type Props = {
  back: () => void;
  Scene?: ComponentType<GameSceneProps>;
  game: SoloRun;
  live?: Live;
  micOff: boolean;
  listening: boolean;
  practice: () => void;
};

export function SoloGame({ back, Scene, game, live, micOff, listening, practice }: Props) {
  const [sceneFailed, setSceneFailed] = useState(false);
  const dimensional = Scene && !sceneFailed;

  useEffect(() => {
    let frame: number;
    function play() {
      game.frame();
      frame = requestAnimationFrame(play);
    }
    play();
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [game]);

  const { phase, getState, offer, summary, busy, retry } = game;
  const { prize } = getState();
  const flat = <FlatScene getState={getState} />;
  const message = {
    aiming: "",
    risking: "",
    plunging: "",
    grabbing: "",
    lifting: "",
    carrying: "",
    dropping: "",
    unwrapping: game.risk && prize ? prize.name + " · " + cash(prize.cents) : "Unwrapping…",
    slipped: !game.risk && getState().targetSlot === null ? "Missed!" : "Slipped!",
    coal: "Coal!",
    snatched: "Snatched! Cane refunded",
    deciding: "",
    attract: "",
  }[phase];

  return (
    <main className={"arcade" + (dimensional ? " dimensional" : "")} data-phase={phase}>
      <header className="scoreboard">
        <button type="button" onClick={back} aria-label="Back to start" className="back">
          ‹
        </button>
        <span className="score">
          <small>Canes</small>
          <span>
            <svg width="18" height="24" viewBox="0 0 22 28" aria-hidden="true">
              <path d="M3 8 Q5-2 15 4 Q20 7 15 14 L8 26" stroke="#fff9e9" strokeWidth="6" fill="none" />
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
      </header>
      <div className="playfield">
        {dimensional ? (
          <ErrorBoundary fallback={flat} onError={() => setSceneFailed(true)}>
            <Suspense fallback={flat}>
              <Scene getState={getState} quality={window.matchMedia("(pointer: coarse), (max-width: 760px)").matches ? "low" : "high"} />
            </Suspense>
          </ErrorBoundary>
        ) : (
          flat
        )}
      </div>
      <div className="dock">
        <div role="status" className="notice">
          {message}
        </div>
        <Feed live={live} />
        {(game.active || game.inFlight) && (
          <Controls
            key={game.turnId}
            input={game.input}
            locked={game.inFlight}
            skip={game.canSkip ? game.skip : undefined}
            getState={getState}
            hint={micOff ? "Mic off · Use keys or touch" : game.risk ? "One free try · Catch the glowing box!" :
              listening ? "Yell to steer · Grab to drop" : undefined}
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
              {game.prizes.length} {game.prizes.length === 1 ? "present" : "presents"} in the sack
            </p>
            <button autoFocus onClick={game.start}>
              One more go
            </button>
          </section>
        </div>
      ) : (
        phase === "deciding" &&
        prize && (
          <div className="veil">
            <section
              className="reward"
              role="dialog"
              aria-labelledby="prize"
              onKeyDown={(e) => {
                if (e.key === "ArrowRight")
                  e.currentTarget.querySelector<HTMLButtonElement>(".feed")?.focus();
                if (e.key === "ArrowLeft") e.currentTarget.querySelector("button")?.focus();
              }}
            >
              <span className="kicker">{live && !live.sample ? "You caught" : "Sample prize"}</span>
              <h2 id="prize">{prize.name}</h2>
              <strong>{cash(prize.cents)}</strong>
              <button autoFocus disabled={busy} onClick={game.keep}>
                Keep it
              </button>
              {offer && (
                <>
                  <div className="or">or</div>
                  <button className="feed" disabled={busy} onClick={game.feed}>
                    Feed the claw
                  </button>
                  <p>
                    8s to win {cash(offer.min)}–{cash(offer.max)}
                    <br />
                    Miss and get coal
                  </p>
                </>
              )}
            </section>
          </div>
        )
      )}
    </main>
  );
}
