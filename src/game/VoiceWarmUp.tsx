import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Word } from "../../shared/contract";
import { nudge } from "../scene/idle";
import { tutorialWords, spoken } from "../voice/words";
import type { useVoice } from "./useVoice";
import "./heard.css";

/** Long enough to enjoy the last word before play starts. */
const FINISH_MS = 800;
const SKIP_MS = 6000;
/** With most of the words in, do not wait forever for one that is not recognised. */
const ENOUGH_MS = 9000;
const ABANDONED_MS = 60_000;

export function VoiceWarmUp({ voice, paused }: { voice: ReturnType<typeof useVoice>; paused?: boolean }) {
  const { feed, endWarmUp, stop } = voice;
  const [said, setSaid] = useState<ReadonlySet<Word>>(new Set());
  const [skippable, setSkippable] = useState(false);
  const called = useRef(new Set<string>());
  const actions = useRef({ endWarmUp, stop });
  actions.current = { endWarmUp, stop };
  const count = said.size;
  const next = tutorialWords.find((word) => !said.has(word));
  const tips: Record<Word, string> = {
    left: "Say “left” to swing Santa to the left.",
    right: "Say “right” to swing the other way.",
    back: "Say “front” to bring Santa toward the glass.",
    forward: "Say “back” to move deeper into the machine.",
    grab: "Say “grab” to finish and start playing.",
  };

  useLayoutEffect(
    () =>
      feed.subscribe((heard) => {
        // A single phrase can contain more words than fit in the game overlay.
        if (!heard) return;
        for (const [i, { word }] of heard.words.entries()) {
          const key = heard.id + "-" + i + "-" + word;
          if (!word || called.current.has(key)) continue;
          if (word !== "grab") nudge(word, heard.level);
          called.current.add(key);
          setSaid((before) => new Set(before).add(word));
        }
      }),
    [feed],
  );

  useEffect(() => {
    const timer = setTimeout(() => setSkippable(true), SKIP_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (paused) return;
    const done = count === tutorialWords.length;
    const timer = done
      ? setTimeout(() => actions.current.endWarmUp(), FINISH_MS)
      : count >= 2
        ? setTimeout(() => actions.current.endWarmUp(), ENOUGH_MS)
        : setTimeout(() => actions.current.stop(), ABANDONED_MS);
    return () => clearTimeout(timer);
  }, [count, paused]);

  return (
    <section className="warm-up" aria-labelledby="warm-up">
      <span className="tutorial-step" role="status">Voice tutorial · {count}/{tutorialWords.length}</span>
      <h2 id="warm-up">How to control Santa</h2>
      <p className="tutorial-tip">{next ? tips[next] : "All set! Get ready."}</p>
      <ul>
        {tutorialWords.map((word) => (
          <li key={word} aria-current={next === word ? "step" : undefined} data-heard={said.has(word) || undefined}>
            {spoken[word]}
            {said.has(word) && <span className="said"> heard</span>}
          </li>
        ))}
      </ul>
      <button className="link" disabled={!skippable} onClick={endWarmUp}>
        Skip
      </button>
    </section>
  );
}
