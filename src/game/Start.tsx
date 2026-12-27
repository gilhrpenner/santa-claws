import { MuteButton, useMachineSound } from "../sound";
import { freshPile } from "../../shared/pile";
import { machine } from "../scene/idle";
import { useState } from "react";
import { Loading, useClearArea } from "./Backdrop";
import { Community } from "./Community";
import type { Connection, Live } from "./convex";
import { GameVideo, type VideoKind } from "./GameVideo";
import { GameTitle } from "./GameTitle";
import { JackpotButton, JackpotDialog, useJackpot } from "./Jackpot";
import { MicNote, MicPrompt } from "./MicPrompt";
import type { useVoice } from "./useVoice";

type Props = {
  connection?: Connection;
  live?: Live | null;
  dimensional: boolean;
  setup: boolean;
  voice: ReturnType<typeof useVoice>;
  start: () => void;
  back: () => void;
  rooms: () => void;
};

export function Start({ connection, live, dimensional, setup, voice, start, back, rooms }: Props) {
  const [video, setVideo] = useState<VideoKind>();
  function showTutorial() {
    if (setup) voice.pauseWarmUp(true);
    setVideo("tutorial");
  }
  function closeVideo() {
    setVideo(undefined);
    if (setup) voice.pauseWarmUp(false);
  }
  const [board, setBoard] = useState(false);
  const [pot, setPot] = useState(false);
  const jackpot = useJackpot(live ? connection : undefined);
  const area = useClearArea();
  useMachineSound(!video && !setup && !voice.pending && !voice.warming, true);
  return (
    <main className={dimensional ? "dimensional front" : "front"}>
      <MuteButton />
      {!setup && (
        <button className="watch-trailer" aria-label="Watch trailer" title="Watch trailer" onClick={() => setVideo("trailer")}>
          <span aria-hidden="true">▶</span> Watch trailer
        </button>
      )}
      {dimensional && (
        <div className="clear-area" ref={area}>
          <Loading />
        </div>
      )}
      <section className="machine" aria-labelledby="title">
        <GameTitle />
        {setup ? (
          <MicPrompt voice={voice} paused={!!video} />
        ) : (
          <div className="choices">
            <button className="solo-start" autoFocus disabled={live === undefined} onClick={start}>
              Play solo
            </button>
            <button className="scream-start" onClick={rooms}>
              Claw Rush <small>2–4 players</small>
            </button>
            {jackpot && <JackpotButton jackpot={jackpot} open={() => setPot(true)} />}
          </div>
        )}
        <MicNote />
        <nav>
          <button className="link" onClick={showTutorial}>▶ How to play</button>
          {setup ? (
            <button className="link" onClick={back}>
              Back to start
            </button>
          ) : (
            <>
              {dimensional && (
                <button className="link" onClick={() => { machine.pile = freshPile(); }}>
                  Refill machine
                </button>
              )}
              {live && (
                <button className="link" onClick={() => setBoard(true)}>
                  Top hauls
                </button>
              )}
            </>
          )}
        </nav>
      </section>
      {video && <GameVideo kind={video} close={closeVideo} start={setup ? undefined : start} />}
      {pot && jackpot && <JackpotDialog jackpot={jackpot} close={() => setPot(false)} />}
      {board && live && connection && (
        <Community live={live} playerKey={connection.key} close={() => setBoard(false)} />
      )}
    </main>
  );
}
