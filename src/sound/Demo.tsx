import { useEffect, useState } from "react";
import { MuteButton } from "./index";
import type { Sound } from "./effects";
import { sound } from "./session";
import "./demo.css";

const labels: Record<Sound, string> = {
  motor: "Crane motor",
  creak: "Rope creak",
  charge: "Charge",
  push: "Push",
  windup: "Elf wind-up",
  shove: "Elf shove",
  tick: "Countdown",
  risk: "Risk round",
  plunge: "Plunge",
  grab: "Grab",
  lift: "Lift",
  carry: "Carry",
  drop: "Drop",
  clatter: "Chute clatter",
  slip: "Slip",
  miss: "Miss",
  snatched: "Snatched",
  coal: "Coal",
  unwrap: "Unwrap",
  gold: "Gold prize",
  jackpot: "Jackpot",
  winner: "Winner",
};

export default function SoundDemo() {
  const [muted, setMuted] = useState(sound.muted);
  const [music, setMusic] = useState(false);
  const [last, setLast] = useState("");
  useEffect(() => {
    const stop = () => {
      if (document.hidden) setMusic(false);
    };
    document.addEventListener("visibilitychange", stop);
    return () => document.removeEventListener("visibilitychange", stop);
  }, []);

  function audition(name: Sound) {
    const mixer = sound.mixer;
    if (!mixer) return setLast("Audio unavailable");
    setLast(labels[name]);
    mixer.preview(name);
  }

  return (
    <main className="sound-demo">
      <MuteButton
        onChange={(value) => {
          setMuted(value);
          setMusic(false);
        }}
      />
      <section>
        <strong>Santa Claws</strong>
        <h1>Sound workshop</h1>
        <button
          disabled={muted}
          aria-pressed={music}
          onClick={() => {
            if (!sound.mixer) return setLast("Audio unavailable");
            sound.mixer.music(!music);
            setMusic(!music);
          }}
        >
          {music ? "Pause music" : "Play music"}
        </button>
        <p role="status">{muted ? "Unmute to play" : last || "Pick a sound to hear it"}</p>
        <div>
          {(Object.keys(labels) as Sound[]).map((name) => (
            <button key={name} disabled={muted} onClick={() => audition(name)}>
              {labels[name]}
            </button>
          ))}
        </div>
        <a href="./">Back to start</a>
      </section>
    </main>
  );
}
