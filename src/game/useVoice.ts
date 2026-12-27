import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { VoiceController, VoiceHandlers, VoiceStatus, Word } from "../../shared/contract";
import type { Calibration } from "../voice/loudness";
import type { Decision } from "../voice/words";
import type { Mode } from "../telemetry";
import { HeardFeed } from "./heard";
import { MicrophoneMonitor, RecognitionTimer } from "./monitoring";

type Controller = VoiceController & {
  rejectWord?: (yell: number, word: Word) => void;
  beginDecision?: (choose: (choice: Decision) => void) => void;
  warmUp?: () => void;
  endWarmUp?: () => Calibration | undefined;
  tune?: (levels: Calibration) => void;
};
export type CreateVoice = (handlers: VoiceHandlers) => Controller;

const labels = {
  idle: "Enable mic",
  asking: "Allow mic access…",
  connecting: "Connecting mic…",
  reconnecting: "Reconnecting mic…",
  warming: "Mic on",
  ready: "Mic on",
  denied: "Retry mic",
  refused: "Retry mic",
  failed: "Retry mic",
};

type Status = keyof typeof labels;

/**
 * Only a player gesture opens the mic. A ready controller has both capture and recognition, after a
 * warm-up for whoever sits down to play.
 */
export function useVoice(
  create: CreateVoice | undefined,
  turnId: string | undefined,
  handlers: Pick<VoiceHandlers, "onMeter" | "onEvent"> & { onDecision?: (choice: Decision) => void },
  followUpGrab = true,
  /** Which game to report speed and mic failures for. Nothing is reported without it. */
  monitored?: Mode,
) {
  const [status, setStatus] = useState<Status>("idle");
  const [feed] = useState(() => new HeardFeed());
  const [recognition] = useState(() => new RecognitionTimer(monitored));
  const levels = useRef<Calibration>(undefined);
  const controller = useRef<Controller | null>(null);
  const permissionTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(handlers);
  const paused = useRef(false);
  const lastYell = useRef(0);
  const offset = useRef(0);
  useLayoutEffect(() => {
    latest.current = handlers;
  }, [handlers]);

  function release() {
    clearTimeout(permissionTimer.current);
    const voice = controller.current;
    controller.current = null;
    void voice?.stop();
    feed.clear();
    recognition.clear();
  }

  function stop() {
    release();
    levels.current = undefined;
    setStatus("idle");
  }

  function start(warmUp = true) {
    if (!create || controller.current) return;
    // A fresh controller numbers yells from one again. Keep them distinct if
    // the player reconnects during the same turn.
    offset.current = lastYell.current;
    const microphone = new MicrophoneMonitor(monitored);
    const voice = create({
      onEvent: (event) => {
        if (voice !== controller.current) return;
        const yell = offset.current + event.yell;
        lastYell.current = Math.max(lastYell.current, yell);
        recognition.hear({ ...event, yell });
        latest.current.onEvent({ ...event, yell });
      },
      onMeter: (meter) => {
        if (voice === controller.current) latest.current.onMeter(meter);
      },
      onHeard: (heard) => {
        if (!paused.current && voice === controller.current) feed.hear(heard);
      },
      onStatus: (value: VoiceStatus) => {
        if (voice !== controller.current) return;
        if (value !== "asking") clearTimeout(permissionTimer.current);
        microphone.status(value);
        const warming = value === "calibrating" && warmUp && !!voice.warmUp;
        const next = warming ? "warming" : value === "calibrating" ? "ready" : value === "idle" ? "failed" : value;
        setStatus(next);
        if (warming && !paused.current) voice.warmUp!();
        if (next === "failed" || next === "denied" || next === "refused") release();
      },
    });
    controller.current = voice;
    if (levels.current) voice.tune?.(levels.current);
    setStatus("asking");
    const fail = (result: "failed" | "timeout") => {
      if (controller.current !== voice) return;
      microphone.end(result);
      release();
      setStatus("failed");
    };
    // A browser can leave getUserMedia pending indefinitely. A late grant
    // belongs to the stopped controller, never to a subsequent attempt.
    permissionTimer.current = setTimeout(() => fail("timeout"), 30_000);
    void voice.start().catch(() => fail("failed"));
  }

  const { onDecision } = handlers;
  useLayoutEffect(() => {
    const voice = controller.current;
    if (!voice || status !== "ready") return;
    recognition.clear();
    if (turnId) voice.beginTurn({ turnId, followUpGrab });
    else if (onDecision && voice.beginDecision) voice.beginDecision(onDecision);
    else return;
    return () => voice.endTurn();
  }, [status, turnId, followUpGrab, onDecision]);

  useEffect(() => release, []);

  function endWarmUp() {
    levels.current = controller.current?.endWarmUp?.();
    feed.clear();
  }

  function rejectWord(yell: number, word: Word) {
    if (yell > offset.current) controller.current?.rejectWord?.(yell - offset.current, word);
  }

  return {
    status,
    ready: status === "ready",
    failed: status === "denied" || status === "refused" || status === "failed",
    pending: status === "asking" || status === "connecting" || status === "reconnecting",
    label: labels[status],
    pauseWarmUp(value: boolean) {
      paused.current = value;
      if (status !== "warming") return;
      if (value) controller.current?.endTurn();
      else controller.current?.warmUp?.();
    },
    warming: status === "warming",
    feed,
    start,
    stop,
    endWarmUp,
    rejectWord,
  };
}
