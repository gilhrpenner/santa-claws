import { useEffect, useEffectEvent, useRef, useState } from "react";
import { clatter, SoundEvents, type Frame } from "./events";
import { mixLevel, roomGain, type Mode } from "./mixer";
import { rattle, sceneBuilding } from "../scene/view";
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
    sound.crowded = mode === "room";
    let raf: number;
    let revision = sound.revision;
    let events: SoundEvents | undefined;
    function draw(now: number) {
      raf = requestAnimationFrame(draw);
      const mixer = sound.running;
      const hits = rattle.splice(0);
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
      const { cues, motion, strikes } = events.read(frame, now);
      const { state } = frame;
      mixer.update(mixLevel(mode, frame), {
        cues,
        motion,
        strikes: [...strikes, ...clatter(hits)],
        music: mode !== "room" && (frame.summary || state.phase === "attract"),
        yelling: (state.players[frame.player ?? 0]?.level ?? 0) > 0,
      });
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

/** Balls rain into the machine behind a menu. Quiet as soon as a mic opens. */
export function useMachineSound(on: boolean, music = false) {
  useEffect(() => {
    let raf: number;
    function draw() {
      raf = requestAnimationFrame(draw);
      const hits = rattle.splice(0);
      if (!on) return;
      // The music starts with the picture. Making it first would hold the picture up.
      if (music && !sceneBuilding()) sound.running?.music(true);
      if (!hits.length) return;
      const strikes = clatter(hits);
      if (!strikes.length) return;
      sound.startMenu();
      sound.running?.update(0.85, { strikes, music });
    }
    raf = requestAnimationFrame(() => {
      if (on && music) sound.startMenu();
      draw();
    });
    return () => {
      cancelAnimationFrame(raf);
      sound.mixer?.clear();
    };
  }, [on, music]);
}

// Plays once the last ball is open, not for somebody who reloads onto the final standings.
export function useRoomWinner(status?: string) {
  const last = useRef(status);
  useEffect(() => {
    if (last.current === "playing" && status === "finished")
      sound.running?.play("winner", roomGain);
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
