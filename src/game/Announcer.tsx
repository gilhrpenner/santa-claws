import { useEffect, useEffectEvent, useState } from "react";
import { beatAt, loadClip, recording, spokenAt, type Call, type ClipName } from "../sound/announcer";
import { liveGain, type Mixer } from "../sound/mixer";
import { sound } from "../sound/session";
import "./announcer.css";

/** Too late to be worth a sound. */
const LATE_MS = 150;

type Shown = { clip: ClipName; beat?: string; said: number; silent: boolean };
const key = (shown: Shown | null) => shown && Object.values(shown).join();

/**
 * Speaks and shows whatever `read` returns, once per frame. The caller owns the clock, so a late or
 * reloaded page joins in the middle. `live` keeps calls quiet for open mics.
 */
export function Announcer({ read, live = false }: { read: () => Call | null; live?: boolean }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const next = useEffectEvent(read);
  const gain = useEffectEvent((clip: ClipName) => (live && clip !== "intro" ? liveGain : 1));

  useEffect(() => {
    let frame: number;
    let last: Call | null = null;
    let speech: ReturnType<Mixer["speak"]> | undefined;
    function draw() {
      frame = requestAnimationFrame(draw);
      const call = next();
      if (!call || call.clip !== last?.clip || call.at < last.at) {
        speech?.stop();
        speech = undefined;
        if (call) void loadClip(call.clip);
      }
      const from = call && call.clip === last?.clip && call.at >= last.at ? last.at : -1;
      last = call;
      if (!call) {
        setShown(null);
        return;
      }
      const { clip, at } = call;
      const mixer = sound.running;
      const voice = recording(clip);
      // The game clears the mixer when a turn starts, on mute and when the page hides. Carry on from
      // the same moment as soon as there is sound, but do not repeat the last syllable.
      if (mixer && voice && !speech?.playing() && at / 1000 < voice.duration - 0.15)
        speech = mixer.speak(voice, gain(clip), at / 1000);
      const beat = beatAt(call);
      if (beat?.cue && beat.at > from && at - beat.at < LATE_MS) mixer?.play(beat.cue, gain(clip));
      const value: Shown = {
        clip,
        beat: beat?.show,
        said: clip === "intro" ? spokenAt.filter(([, start]) => start <= at).length : 0,
        silent: sound.muted,
      };
      setShown((before) => (key(before) === key(value) ? before : value));
    }
    draw();
    return () => {
      cancelAnimationFrame(frame);
      speech?.stop();
    };
  }, []);

  return (
    <div className="announcer" data-clip={shown?.clip}>
      {/* Never name a command here. A screen reader could still be talking when the mic opens. */}
      <span className="announcer-status" role="status">
        {shown?.clip === "intro" && shown.silent ? "Get ready. Starting in a few seconds." : ""}
      </span>
      {shown && (
        <div aria-hidden="true">
          {shown.clip === "intro" && !shown.beat ? (
            <p className="announcer-brief">
              Say
              <span>
                {spokenAt.map(([word], i) => (
                  <b key={word} data-said={i < shown.said || undefined}>
                    {word}
                  </b>
                ))}
              </span>
              to move your Santa!
            </p>
          ) : (
            shown.beat && (
              <strong key={shown.beat} className={shown.beat.length < 2 ? "announcer-digit" : undefined}>
                {shown.beat}
              </strong>
            )
          )}
        </div>
      )}
    </div>
  );
}
