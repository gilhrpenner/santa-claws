import type { Connection } from "../game/convex";
import { useEffect, useRef, useState } from "react";
import type { VoiceMeter, VoiceStatus, Word } from "../../shared/contract";
import santa from "../santa.svg";
import { createVoiceController } from "./index";
import { quiet } from "./loudness";
import { voiceToken } from "./token";
import { wav } from "./wav";
import { spoken } from "./words";
import "./demo.css";

const steps = [
  ["room", "Stay quiet for a moment."],
  ["whisper", "Whisper “left” or “right” close to the mic."],
  ["talk", "Say “front” or “back” in your normal voice."],
  ["scream", "Give your loudest comfortable “grab”."],
] as const;
const problems: Partial<Record<VoiceStatus, string>> = {
  denied: "Allow microphone access in your browser settings, then retry.",
  refused: "Voice unavailable. Check the server settings or limits, or try the local meter.",
  failed: "Voice disconnected. Check your mic and connection, then retry.",
};
type Result = { yell: number; word: Word; ms: number };

export default function VoiceDemo({ connection }: { connection?: Connection }) {
  const controller = useRef<ReturnType<typeof createVoiceController> | null>(null);
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [step, setStep] = useState(0);
  const [measuring, setMeasuring] = useState(false);
  const [live, setLive] = useState(false);
  const [local, setLocal] = useState(false);
  const [endpointMs, setEndpoint] = useState(700);
  const [noise, setNoise] = useState(false);
  const [keyterms, setKeyterms] = useState(true);
  const [noContext, setNoContext] = useState(false);
  const [pilot, setPilot] = useState(true);
  const [meter, setMeter] = useState<VoiceMeter>(quiet);
  const [db, setDb] = useState(-100);
  const [queue, setQueue] = useState<string[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const [yells, setYells] = useState(0);
  const [saving, setSaving] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const clips = useRef({ rate: 0, frames: [] as Int16Array<ArrayBuffer>[] });
  const hasMic = !problems[status] && status !== "idle";
  const canTest = status === "ready" || status === "calibrating";

  useEffect(() => () => { void controller.current?.stop(); }, []);

  function clearClips() {
    clips.current.frames = [];
    setSeconds(0);
  }

  function download() {
    const { frames, rate } = clips.current;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(wav(frames, rate));
    link.download = "santa-claws.wav";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function start(localOnly: boolean) {
    void controller.current?.stop();
    setLocal(localOnly);
    setStep(0);
    setResults([]);
    setYells(0);
    clearClips();
    const starts = new Map<number, number>();
    const voice = createVoiceController({
      onStatus(value) {
        setStatus(value);
        if (value === "idle" || problems[value]) {
          setLive(false);
          setMeasuring(false);
          setDb(-100);
        }
      },
      onMeter: setMeter,
      onEvent(event) {
        const now = performance.now();
        if (event.kind === "hold" && !starts.has(event.yell)) {
          starts.set(event.yell, now);
          starts.delete(event.yell - 64);
          setYells(event.yell);
        }
        if (event.kind === "word") {
          const ms = Math.round(now - (starts.get(event.yell) ?? now));
          setResults(old => [{ yell: event.yell, word: event.word, ms }, ...old].slice(0, 6));
        }
      },
    }, voiceToken(connection?.client, connection?.key ?? "", connection?.ready), {
      endpointMs, noiseSuppression: noise, keyterms, noContext, localOnly,
      onQueue: setQueue,
      onDb: value => setDb(Math.round(value)),
      onClipFrame: saving ? (frame, rate) => {
        const clip = clips.current;
        if (clip.frames.length >= 2400) return;
        clip.rate = rate;
        clip.frames.push(frame);
        setSeconds(Math.ceil(clip.frames.length / 20));
      } : undefined,
    });
    controller.current = voice;
    void voice.start();
  }

  async function measure() {
    const voice = controller.current;
    if (!voice) return;
    setMeasuring(true);
    await voice.calibrate(steps[step][0]);
    if (controller.current === voice) {
      setMeasuring(false);
      setStep(step + 1);
    }
  }

  function toggleTurn() {
    if (live) controller.current?.endTurn();
    else controller.current?.beginTurn({ turnId: crypto.randomUUID(), followUpGrab: pilot });
    setLive(!live);
  }

  function stop() {
    void controller.current?.stop();
    controller.current = null;
  }

  return (
    <main className="voice-demo">
      <div className="voice-board">
        <header>
          <img src={santa} alt="" />
          <div><strong>Santa Claws</strong><h1>Voice check</h1></div>
          <a href="?">Back to game</a>
        </header>
        <div className="voice-grid">
          <section className="voice-setup">
            <div className="voice-row">
              <h2>{live ? "Try a yell" : "Mic setup"}</h2>
              <span role="status">{status}</span>
            </div>
            {!hasMic ? <>
              {problems[status] && <p role="alert">{problems[status]}</p>}
              <p>Wear headphones and sit apart from other players. A call app may change your mic level.</p>
              <div className="voice-actions">
                <button onClick={() => start(true)}>Local meter</button>
                <button className="voice-light" onClick={() => start(false)}>Connect AssemblyAI</button>
              </div>
              <p className="voice-note">Local mode stays on this device. Connecting sends yells and 150 ms of preceding sound to AssemblyAI during a test turn.</p>
            </> : <>
              {canTest && !live && step < steps.length && <>
                <ol>{steps.map(([name], index) => (
                  <li key={name} aria-current={index === step ? "step" : undefined}>
                    {index < step ? "✓ " : ""}{name}
                  </li>
                ))}</ol>
                <p>{steps[step][1]}</p>
                <button disabled={measuring} onClick={measure}>
                  {measuring ? "Listening…" : "Measure " + steps[step][0]}
                </button>
              </>}
              {canTest && (live || step === steps.length) && <>
                <p>{live ? (pilot ? "Try “left”, “right”, “front” and “back”, then hold “left” straight into “grab”." : "Try “left”, “right”, “front” and “back”. Only the pilot can grab.") : "Ready for a test turn."}</p>
                <button onClick={toggleTurn}>{live ? "End test" : "Start test"}</button>
              </>}
              {!canTest && <p>{status === "asking" ? "Allow microphone access to start." : "Waiting for AssemblyAI…"}</p>}
              <div className="voice-row voice-stop">
                {canTest && !live && step < steps.length &&
                  <button className="voice-link" disabled={measuring} onClick={toggleTurn}>Skip setup</button>}
                <button className="voice-link" onClick={stop}>Stop mic</button>
              </div>
              <p className="voice-note">{local ? "Local only · word recognition is off" : "AssemblyAI · live recognition"}</p>
            </>}
          </section>
          <section className="voice-monitor">
            <div className="voice-row"><h2>Live meter</h2><b>{db} dBFS</b></div>
            <div className="voice-meter" role="meter" aria-label="Loudness" aria-valuenow={meter.level * 5}
              aria-valuemin={0} aria-valuemax={5} aria-valuetext={meter.label}>
              {[1, 2, 3, 4, 5].map(n => <i key={n} data-on={meter.level * 5 >= n} />)}
            </div>
            <div className="voice-row"><strong>{meter.label}</strong><span>Yells · {yells}</span></div>
            <div className="voice-queue">Queue · {queue.join(" → ") || "empty"}</div>
            <h3>Recognised words</h3>
            {results.length ? <ul>{results.map(({ yell, word, ms }) => (
              <li className="voice-row" key={yell + word}><span>#{yell} &nbsp; {spoken[word]}</span><b>{ms} ms</b></li>
            ))}</ul> : <p className="voice-note">Word and time from yell start will appear here.</p>}
          </section>
        </div>
        <section className="voice-options">
          <h2>Test settings</h2>
          <fieldset disabled={hasMic}>
            <label>Endpoint
              <select value={endpointMs} onChange={event => setEndpoint(Number(event.target.value))}>
                {[500, 700, 1200].map(ms => <option key={ms} value={ms}>{ms} ms</option>)}
              </select>
            </label>
            <label><input type="checkbox" checked={pilot} onChange={() => setPilot(!pilot)} /> Pilot</label>
            <label><input type="checkbox" checked={noise} onChange={() => setNoise(!noise)} /> Noise suppression</label>
            <label><input type="checkbox" checked={keyterms} onChange={() => setKeyterms(!keyterms)} /> Keyterms</label>
            <label><input type="checkbox" checked={noContext} onChange={() => setNoContext(!noContext)} /> No prior context</label>
            <label><input type="checkbox" checked={saving} onChange={() => { clearClips(); setSaving(!saving); }} /> Keep local clips</label>
          </fieldset>
          {saving && <div className="voice-row voice-saving">
            <p className="voice-note">Includes all sound during test turns, up to 2 minutes. Download before restarting the mic or leaving.</p>
            <button disabled={!seconds} onClick={download}>Download my clips ({seconds}s)</button>
          </div>}
        </section>
      </div>
    </main>
  );
}
