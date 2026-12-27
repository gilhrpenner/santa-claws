import { MuteButton } from "../sound";
import { useState } from "react";
import santa from "../santa.svg";
import { Community } from "./Community";
import type { Connection, Live } from "./convex";
import type { useVoice } from "./useVoice";

type Props = {
  connection?: Connection;
  nickname: string;
  live?: Live | null;
  dimensional: boolean;
  setup: boolean;
  voice: ReturnType<typeof useVoice>;
  start: (yell: boolean) => void;
  rooms: () => void;
};

export function Start({
  connection,
  nickname,
  live,
  dimensional,
  setup,
  voice,
  start,
  rooms,
}: Props) {
  const [board, setBoard] = useState(false);
  return (
    <main>
      <MuteButton />
      <section className="machine" aria-labelledby="title">
        <img className="santa" alt="" src={santa} />
        <h1 id="title">Santa Claws</h1>
        {!setup && (
          <>
            <button className="scream-start" onClick={rooms}>
              Scream-Off <small>2–4 friends</small>
            </button>
            <span className="solo-label">Solo</span>
          </>
        )}
        <div className="choices">
          {setup ? (
            <button
              disabled={voice.status !== "calibrating" || voice.sampling}
              onClick={voice.start}
            >
              {voice.sampling ? "Listening…" : voice.label}
            </button>
          ) : (
            <button disabled={live === undefined} onClick={() => start(true)}>
              Yell
            </button>
          )}
          <button autoFocus disabled={live === undefined} onClick={() => start(false)}>
            Play without mic
          </button>
        </div>
        <p className="mic-note">Sound goes to AssemblyAI to recognise words. We don’t keep it.</p>
        <nav>
          {setup && voice.status === "calibrating" ? (
            <button className="link" disabled={voice.sampling} onClick={voice.skip}>
              Skip setup
            </button>
          ) : (
            <>
              <a href="?demo=yell">Yell test</a>
              {live && (
                <button className="link" onClick={() => setBoard(true)}>
                  Top hauls
                </button>
              )}
              {dimensional && <a href="?view=flat">Switch to 2D</a>}
            </>
          )}
        </nav>
      </section>
      <footer>
        {live
          ? nickname + " · " + live.active + " active" + (live.sample ? " · Sample prizes" : "")
          : live === null
            ? "Practice machine"
            : "Connecting…"}
      </footer>
      {board && live && connection && (
        <Community live={live} playerKey={connection.key} close={() => setBoard(false)} />
      )}
    </main>
  );
}
