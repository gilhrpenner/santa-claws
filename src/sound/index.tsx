import { useEffect, useEffectEvent, useRef, useState } from "react";
import { SoundEvents, type Frame } from "./events";
import { mixLevel, quietGain, type Mode } from "./mixer";
import { sound } from "./session";
import "./sound.css";

export function useSoundSession(demo: string | null) {
  useEffect(() => {
    if (!demo || demo === "sound") return sound.listen();
  }, [demo]);
}

export function useGameSound(mode: Mode, read: () => Frame | undefined) {
  const sample = useEffectEvent(read);
  useEffect(() => {
    let raf: number;
    let revision = sound.revision;
    let events: SoundEvents | undefined;
    function draw(now: number) {
      raf = requestAnimationFrame(draw);
      const mixer = sound.running;
      // Don't replay queued animation or a stale result after unlock/rejoin.
      if (revision !== sound.revision) {
        revision = sound.revision;
        events = undefined;
      }
      if (!mixer) return;
      const frame = sample();
      if (!frame) {
        if (events) mixer.clear();
        events = undefined;
        return;
      }
      events ??= new SoundEvents();
      const { cues, motion } = events.read(frame, now);
      mixer.update(mixLevel(mode, frame), cues, motion);
      for (const cue of cues) {
        if (
          (cue === "grab" || cue === "slip") &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches
        )
          navigator.vibrate?.(cue === "grab" ? 22 : 13);
      }
    }
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      sound.mixer?.clear();
    };
  }, [mode]);
}

// The last RoomMatch unmounts before the final standings appear.
export function useRoomWinner(status?: string) {
  const last = useRef(status);
  useEffect(() => {
    if (last.current === "playing" && status === "finished")
      sound.running?.play("winner", quietGain);
    last.current = status;
    if (status === "finished") return () => sound.mixer?.clear();
  }, [status]);
}

export function MuteButton({ onChange }: { onChange?: (muted: boolean) => void }) {
  const [muted, setMuted] = useState(sound.muted);
  const label = muted ? "Unmute game sound" : "Mute game sound";
  return (
    <button
      type="button"
      className="sound-toggle"
      aria-label={label}
      title={label}
      onClick={() => {
        setMuted(sound.toggle());
        onChange?.(sound.muted);
      }}
    >
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path fill="currentColor" d="M3 9h4l5-4v14l-5-4H3z" />
        <path d={muted ? "M16 9l6 6m0-6-6 6" : "M16 9q3 3 0 6m3-9q6 6 0 12"} />
      </svg>
    </button>
  );
}
