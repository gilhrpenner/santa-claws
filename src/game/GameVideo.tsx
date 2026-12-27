import { useLayoutEffect, useRef, useState } from "react";
import { publicFile } from "../files";
import { sound } from "../sound/session";
import "./how-to-play.css";

export type VideoKind = "tutorial" | "trailer";

export function GameVideo({ kind, close, start }: { kind: VideoKind; close: () => void; start?: () => void }) {
  const trailer = kind === "trailer";
  const title = trailer ? "Santa Claws trailer" : "How to play Santa Claws";
  const dialog = useRef<HTMLDialogElement>(null);
  const [ended, setEnded] = useState(false);
  const [error, setError] = useState(false);

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  return (
    <dialog
      className="how-to-play"
      ref={dialog}
      aria-label={title}
      onCancel={close}
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape" || document.fullscreenElement) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        const { clientX, clientY } = event;
        if (clientX < left || clientX >= right || clientY < top || clientY >= bottom) close();
      }}
    >
      {error ? (
        trailer ? <p>Couldn’t load the trailer. Please try again later.</p> : <p>Allow your mic. Say left, right, front or back. Louder words move Santa farther.
          Say grab or press Space to catch a ball.</p>
      ) : (
        <div className="video-frame">
          <video
            src={publicFile(trailer ? "/video/trailer.mp4" : "/video/how-to-play.mp4")}
            controls
            autoPlay
            playsInline
            muted={sound.muted || (import.meta.env.DEV && import.meta.env.VITE_PLAYWRIGHT_SILENT === "1")}
            onEnded={() => setEnded(true)}
            onPlay={() => setEnded(false)}
            onError={() => setError(true)}
            aria-label={title + ", with on-screen captions"}
          />
        </div>
      )}
      <div className="video-actions">
        {start && <button type="button" onClick={close}>{ended || error ? "Back to menu" : "Skip"}</button>}
        <button type="button" onClick={() => { close(); start?.(); }}>{start ? "Play solo" : "Back to voice tutorial"}</button>
      </div>
    </dialog>
  );
}
