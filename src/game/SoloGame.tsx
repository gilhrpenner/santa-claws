import { ErrorBoundary } from "@sentry/react";
import { Suspense, useEffect, useReducer, useState, type ComponentType } from "react";
import type { GameSceneProps } from "../../shared/contract";
import { FlatScene } from "./FlatScene";
import { Controls } from "./Controls";
import { SoloRun } from "./solo";
import { createSampleService, type SoloService } from "./service";
import { useVoice, type CreateVoice } from "./useVoice";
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
  service?: SoloService;
  createVoice?: CreateVoice;
};

export function SoloGame({ back, Scene, service, createVoice }: Props) {
  const [game] = useState(() => new SoloRun(service ?? createSampleService()));
  const [, redraw] = useReducer((n) => n + 1, 0);
  const voice = useVoice(createVoice, game.turnId, {
    onEvent: (event) => game.input(event, "voice"),
    onMeter: () => {},
  });

  useEffect(() => {
    game.onChange = redraw;
    let frame: number;
    function play() {
      game.frame();
      frame = requestAnimationFrame(play);
    }
    play();
    return () => {
      cancelAnimationFrame(frame);
      game.onChange = undefined;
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
    <main className={"arcade" + (Scene ? " dimensional" : "")} data-phase={phase}>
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
        {Scene ? (
          <ErrorBoundary fallback={flat}>
            <Suspense fallback={flat}>
              <Scene getState={getState} quality={window.innerWidth < 640 ? "low" : "high"} />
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
        {createVoice && game.active && voice.status !== "ready" && (
          <button className="voice-start" disabled={voice.sampling} onClick={voice.start}>
            {voice.label}
          </button>
        )}
        {(game.active || game.inFlight) && (
          <Controls
            key={game.turnId}
            input={game.input}
            locked={game.inFlight}
            skip={game.canSkip ? game.skip : undefined}
            getState={getState}
            hint={game.risk ? "One free try · Catch the glowing box!" : undefined}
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
              <span className="kicker">{service ? "You caught" : "Sample prize"}</span>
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
