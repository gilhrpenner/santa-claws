import { useEffect, useRef, useState } from "react";
import type { Control, VoiceMeter, YellEvent } from "../../shared/contract";
import { Controls } from "./Controls";
import { FlatScene } from "./FlatScene";
import { drills, scoreRows, Trial, type Drill, type Score } from "./drills";
import { useVoice, type CreateVoice } from "./useVoice";
import "./game.css";
import "./drills.css";

function Results({ scores, close }: { scores: Score[]; close: () => void }) {
  const [copied, setCopied] = useState("");
  const rows = [["Measure", "Voice", "Keys", "Goal"], ...scoreRows(scores)];
  async function copy() {
    try {
      await navigator.clipboard.writeText(rows.map((row) => row.join("\t")).join("\n"));
      setCopied("Copied!");
    } catch {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(".results table")!);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      setCopied("Selected · copy");
    }
  }
  return (
    <div className="veil">
      <section className="results reward" role="dialog" aria-label="Drill results">
        <h2>Drill scores</h2>
        <table>
          <thead>
            <tr>
              {rows[0].map((title) => (
                <th key={title}>{title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(1).map((row) => (
              <tr key={row[0]}>
                {row.map((cell, i) => (
                  <td key={i}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p>Keys rehearse the prompts. Voice scores need a mic. A dash means no measurement yet.</p>
        <div>
          <button autoFocus onClick={close}>
            Drills
          </button>
          <button onClick={copy}>{copied || "Copy scores"}</button>
        </div>
      </section>
    </div>
  );
}

export function YellDemo({ createVoice }: { createVoice?: CreateVoice }) {
  const [preview] = useState(() => new Trial("targets", 2, "keys", 0));
  const [trial, setTrial] = useState<Trial>();
  const [scores, setScores] = useState<Score[]>([]);
  const [results, setResults] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [source, setSource] = useState<Control>("keys");
  const countdown = useRef<HTMLSpanElement>(null);
  const reaction = useRef<HTMLSpanElement>(null);
  function input(event: YellEvent, control: Control) {
    if (trial?.control !== control || trial.score) return;
    trial.input(event, performance.now());
    if (reaction.current && event.kind !== "end") {
      reaction.current.textContent = event.kind === "word" ? event.word : "Charging";
    }
  }
  function meter(m: VoiceMeter) {
    if (trial?.control !== "voice" || trial.score) return;
    trial.meter(m, performance.now());
    if (reaction.current) reaction.current.textContent = m.label;
  }
  const voice = useVoice(
    createVoice,
    trial?.control === "voice" ? "trial-" + trial.started : undefined,
    { onEvent: (e) => input(e, "voice"), onMeter: meter },
  );
  const usingVoice = source === "voice" && voice.status === "ready";
  function begin(drill: Drill) {
    const control = usingVoice ? "voice" : "keys";
    setScores((history) => history.filter((s) => s.drill !== drill || s.control !== control));
    setFeedback("");
    setTrial(new Trial(drill, 0, control, performance.now()));
  }

  useEffect(() => {
    if (!trial) return;
    const current = trial;
    if (trial.control === "voice" && voice.failed) {
      setTrial(undefined);
      setSource("keys");
      return;
    }
    let frame: number;
    function tick() {
      const now = performance.now();
      const scored = current.score;
      const done = current.frame(now);
      if (countdown.current)
        countdown.current.textContent = Math.max(0, Math.ceil(5 - (now - current.started) / 1000)) + "s";
      if (!scored && current.score) {
        const score = current.score;
        setScores((previous) => [...previous, score]);
        setFeedback(score.correct ? "Hit!" : "Miss");
      }
      if (done) {
        const { drill, index, control } = current;
        setFeedback("");
        if (index + 1 < drills[drill].count) {
          setTrial(new Trial(drill, index + 1, control, now));
        } else {
          setTrial(undefined);
          setResults(true);
        }
      } else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [trial, voice.failed]);

  return (
    <main className="arcade lab">
      <header className="scoreboard">
        {trial ? (
          <button className="back" aria-label="End drill" onClick={() => setTrial(undefined)}>
            ×
          </button>
        ) : (
          <a className="home" href="?view=flat" aria-label="Back">
            ‹
          </a>
        )}
        <div aria-live="polite">
          <small>
            {trial
              ? drills[trial.drill].name + " · " + (trial.index + 1) + "/" + drills[trial.drill].count
              : "Santa Claws"}
          </small>
          {trial ? feedback || trial.prompt : "Yell test"}
        </div>
        {trial ? (
          <span className="time" ref={countdown}>
            5s
          </span>
        ) : (
          <button onClick={() => setResults(true)}>Scores</button>
        )}
      </header>
      <div className="playfield">
        <FlatScene getState={(trial ?? preview).getState} target={(trial ?? preview).target} />
      </div>
      <div className="dock">
        {trial ? (
          <>
            <Controls
              key={trial.started}
              getState={trial.getState}
              input={input}
              hint={
                <>
                  <span ref={reaction}>{trial.control === "voice" ? "Listening" : "Keys"}</span>
                  {trial.drill === "sweep" ? " · Louder swings Santa" : " · Hold, release, grab"}
                </>
              }
            />
          </>
        ) : (
          <section className="controls">
            <div className="sources">
              {createVoice ? (
                <>
                  <button aria-pressed={!usingVoice} onClick={() => { voice.stop(); setSource("keys"); }}>
                    Keys
                  </button>
                  <button
                    aria-pressed={usingVoice}
                    disabled={voice.sampling}
                    onClick={() => {
                      setSource("voice");
                      voice.start();
                    }}
                  >
                    {voice.label}
                  </button>
                </>
              ) : (
                "Keyboard rehearsal · 5s per go"
              )}
            </div>
            <div className="drill-picker">
              {(Object.keys(drills) as Drill[]).map((drill) => (
                <button
                  key={drill}
                  disabled={drill === "levels" && !usingVoice}
                  onClick={() => begin(drill)}
                >
                  {drills[drill].name}
                  <small>{drill === "levels" && !usingVoice ? "Mic" : "×" + drills[drill].count}</small>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
      {results && <Results scores={scores} close={() => setResults(false)} />}
    </main>
  );
}
