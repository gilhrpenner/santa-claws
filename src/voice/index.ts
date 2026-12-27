import type { VoiceController, VoiceHandlers, VoiceStatus, Word } from "../../shared/contract";
import { Assembly, type GetToken, type RecognitionOptions } from "./assembly";
import { defaults, Loudness, quiet, reference, type Calibration, type Step } from "./loudness";
import { AudioGate, type Reading } from "./loudness/frames";
import processorUrl from "./loudness/worklet.ts?worker&url";
import { Matcher, type GameTurn, type Signal } from "./matcher";
import { WarmUp } from "./warmUp";
import type { Decision } from "./words";

type Options = RecognitionOptions & {
  endpointMs?: number;
  noiseSuppression?: boolean;
  localOnly?: boolean;
  /** What the page itself may be adding to the mic, in decibels. */
  spill?: () => number;
  onQueue?: (queue: string[]) => void;
  onDb?: (db: number) => void;
  onClipFrame?: (frame: Int16Array<ArrayBuffer>, rate: number) => void;
};

type GameVoice = VoiceController & {
  /** Reports a rejected server write with the original word event's yell number and word. */
  rejectWord: (yell: number, word: Word) => void;
  beginDecision: (choose: (choice: Decision) => void) => void;
  /** Listens for the commands before play. Words arrive through `onHeard`, never as events. */
  warmUp: () => void;
  /** Ends the warm-up. The mic is then ready. */
  endWarmUp: () => Calibration | undefined;
  /** Call before `start`. */
  tune: (levels: Calibration) => void;
};

export function createVoiceController(
  handlers: VoiceHandlers, getToken: GetToken, options: Options = {},
): GameVoice {
  const matcher = new Matcher(options.endpointMs);
  const gate = new AudioGate();
  const calibration = { ...defaults };
  let detector = new Loudness();
  let preview = new Loudness();
  let context: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let worklet: AudioWorkletNode | undefined;
  let session: Assembly | undefined;
  let generation = 0;
  let inTurn = false;
  let boundary = 0;
  let armed = false;
  let calibrated = false;
  let localOrder = 0;
  let finishStart: (() => void) | undefined;
  let capture: { step: Step; readings: number[]; done: () => void } | undefined;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  let muted: ReturnType<typeof setTimeout> | undefined;
  let lastReading = 0;
  let lastQueue = "";
  let choose: ((choice: Decision) => void) | undefined;
  let warm: WarmUp | undefined;
  let warmYell: number | undefined;

  function dispatch(signal: Signal) {
    const effects = matcher.dispatch(performance.now(), signal);
    for (const effect of effects) {
      switch (effect.kind) {
        case "silence":
          for (const frame of gate.silence(effect.on)) session?.send(frame);
          break;
        case "ForceEndpoint":
          if (options.localOnly) {
            // A meter-only run has no recognizer. Complete the queue entry
            // without producing a word or retaining any speech.
            dispatch({ kind: "message", socket: 0, turn_order: localOrder++, end_of_turn: true, transcript: "" });
          } else session?.send("ForceEndpoint");
          break;
        case "reconnect":
          session?.resyncFailed();
          break;
        case "resync":
          break;
        case "decision":
          choose?.(effect.choice);
          break;
        case "heard": {
          const { id, yell, words, level } = effect;
          handlers.onHeard?.({ id, yell, words, level });
          break;
        }
        default:
          if (choose) break;
          if (!warm) handlers.onEvent(effect);
          else if (effect.kind === "word") warm.word(effect.yell, effect.word);
          else warmYell = effect.kind === "hold" ? effect.yell : undefined;
      }
    }
    if (options.onQueue) {
      const queue = matcher.queue;
      const value = queue.join();
      if (value !== lastQueue) {
        lastQueue = value;
        options.onQueue(queue);
      }
    }
  }

  function reset(socket: number) {
    detector.reset();
    gate.silence(true);
    dispatch({ kind: "socket", socket });
  }

  function status(value: VoiceStatus) {
    if (value !== "connecting" && value !== "reconnecting") {
      finishStart?.();
      finishStart = undefined;
    }
    if (value === "denied" || value === "refused" || (value === "failed" && !session?.waitingForTurnEnd)) {
      void release();
    } else {
      if (value === "idle" && inTurn) {
        // A hidden tab must not start streaming the previous turn on restore.
        inTurn = false;
        dispatch({ kind: "leave" });
        session?.setTurn(false);
      }
      const enabled = value !== "idle" && value !== "failed";
      if (enabled) lastReading = performance.now();
      for (const track of stream?.getTracks() ?? []) track.enabled = enabled;
      if (!enabled) {
        capture?.done();
        capture = undefined;
        handlers.onMeter(quiet);
      }
    }
    handlers.onStatus(value === "ready" && !calibrated ? "calibrating" : value);
  }

  function read(reading: Reading) {
    lastReading = performance.now();
    const listening = inTurn && armed && (options.localOnly || session?.ready) === true;
    if (typeof reading !== "number") {
      if (listening && context) options.onClipFrame?.(reading, context.sampleRate);
      session?.send(gate.frame(reading, listening, matcher.betweenYells));
      return;
    }
    options.onDb?.(reading);
    if (capture) {
      const { step, readings, done } = capture;
      readings.push(reading);
      if (readings.length >= 60) {
        calibration[step] = reference(step, readings);
        detector = new Loudness(calibration);
        preview = new Loudness(calibration);
        capture = undefined;
        if (step === "scream") {
          calibrated = true;
          handlers.onStatus("ready");
        }
        done();
      }
    }
    // Between warm-up words, keep up with the sound of the room.
    if (warm && listening && detector.idle) detector.retune(warm.listening);
    const { meter, change } = (listening ? detector : preview).step(reading, options.spill?.(), !!choose);
    handlers.onMeter(meter);
    if (listening && change) dispatch(change);
    else if (listening || session?.ready) dispatch({ kind: "tick" });
    if (listening) warm?.read(reading, warmYell);
  }

  function hideLocal(event: Event) {
    if (event.type === "pagehide" || document.hidden) void stop();
  }

  function levels(value: Calibration) {
    Object.assign(calibration, value);
    detector = new Loudness(calibration);
    preview = new Loudness(calibration);
    calibrated = true;
  }

  async function release() {
    generation++;
    choose = undefined;
    warm = warmYell = undefined;
    finishStart?.();
    finishStart = undefined;
    clearInterval(watchdog);
    clearTimeout(muted);
    document.removeEventListener("visibilitychange", hideLocal);
    window.removeEventListener("pagehide", hideLocal);
    capture?.done();
    capture = undefined;
    inTurn = false;
    session?.stop();
    session = undefined;
    reset(0);
    dispatch({ kind: "leave" });
    localOrder = 0;
    if (worklet) {
      worklet.port.onmessage = null;
      worklet.port.close();
      worklet.disconnect();
      worklet = undefined;
    }
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    const closing = context;
    context = undefined;
    handlers.onMeter(quiet);
    await closing?.close().catch(() => {});
  }

  async function stop() {
    const closing = release();
    handlers.onStatus("idle");
    await closing;
  }

  async function start() {
    if (context) return;
    const id = ++generation;
    const fail = () => { if (generation === id) status("failed"); };
    handlers.onStatus("asking");
    try {
      // Both calls happen in the user gesture, before any await (notably iOS).
      const audio = context = new AudioContext();
      if (!audio.audioWorklet || !navigator.mediaDevices?.getUserMedia) return fail();
      const mic = navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, autoGainControl: false,
          noiseSuppression: options.noiseSuppression ?? false },
      }).then(source => {
        if (id !== generation) source.getTracks().forEach(track => track.stop());
        else stream = source;
        return source;
      });
      const [source] = await Promise.all([mic, audio.resume(), audio.audioWorklet.addModule(processorUrl)]);
      if (id !== generation) return;
      const [track] = source.getAudioTracks();
      if (!track || track.readyState === "ended") return fail();
      track.onended = fail;
      // A brief OS interruption can mute, then restore, a healthy track.
      const checkMute = () => {
        if (id !== generation) return;
        clearTimeout(muted);
        if (track.muted) muted = setTimeout(fail, 2500);
      };
      track.onmute = track.onunmute = checkMute;
      checkMute();
      worklet = new AudioWorkletNode(audio, "santa-voice", {
        channelCount: 1, channelCountMode: "explicit", numberOfOutputs: 0,
      });
      worklet.onprocessorerror = fail;
      worklet.port.onmessage = ({ data }: MessageEvent<Reading | string>) => {
        if (id !== generation) return;
        if (typeof data === "string") armed = data === String(boundary);
        else read(data);
      };
      audio.createMediaStreamSource(source).connect(worklet);
      lastReading = performance.now();
      watchdog = setInterval(() => {
        if (document.hidden) lastReading = performance.now();
        else if (performance.now() - lastReading > 2500) fail();
      }, 500);
      if (options.localOnly) {
        document.addEventListener("visibilitychange", hideLocal);
        window.addEventListener("pagehide", hideLocal);
        status("ready");
      } else {
        session = new Assembly(audio.sampleRate, getToken, {
          status, reset,
          message: (socket, message) => dispatch({ ...message, kind: "message", socket }),
        }, options);
        const connected = new Promise<void>(resolve => { finishStart = resolve; });
        session.start();
        await connected;
      }
    } catch (error) {
      if (id !== generation) return;
      status(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "failed");
    }
  }

  function beginTurn(turn: GameTurn) {
    armed = false;
    worklet?.port.postMessage(String(++boundary));
    detector.reset();
    gate.silence(true);
    dispatch({ kind: "turn", ...turn });
    inTurn = true;
    session?.setTurn(true);
  }

  function endTurn() {
    inTurn = false;
    dispatch({ kind: "leave" });
    gate.silence(true);
    choose = undefined;
    session?.setTurn(false);
  }

  return {
    start, stop,
    async calibrate(step) {
      if (!context || capture || inTurn || !(options.localOnly || session?.ready)) return;
      handlers.onStatus("calibrating");
      await new Promise<void>(done => { capture = { step, readings: [], done }; });
    },
    beginDecision(onChoice) {
      if (!worklet || capture || inTurn) return;
      choose = onChoice;
      beginTurn({ turnId: "decision", followUpGrab: false, deciding: true });
    },
    warmUp() {
      if (!worklet || capture || inTurn) return;
      warm ??= new WarmUp();
      warmYell = undefined;
      beginTurn({ turnId: "warm-up", followUpGrab: true, every: true });
    },
    endWarmUp() {
      if (!warm) return;
      const result = warm.result;
      endTurn();
      warm = warmYell = undefined;
      levels(result ?? defaults);
      if (options.localOnly || session?.ready) handlers.onStatus("ready");
      return result ?? defaults;
    },
    tune: levels,
    beginTurn(turn) {
      if (!worklet || capture) return;
      const skipped = !calibrated;
      calibrated = true;
      beginTurn(turn);
      if (skipped && (options.localOnly || session?.ready)) handlers.onStatus("ready");
    },
    endTurn,
    rejectWord(yell, word) { dispatch({ kind: "rejected", yell, word }); },
  };
}
