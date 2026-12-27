import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { VoiceController, VoiceHandlers, VoiceStatus } from "../../shared/contract";

const calibration = ["room", "whisper", "talk", "scream"] as const;

export type CreateVoice = (handlers: VoiceHandlers) => VoiceController;

/** The caller owns the mic choice. Opening a page never opens a microphone. */
export function useVoice(
  create: CreateVoice | undefined,
  turnId: string | undefined,
  handlers: Pick<VoiceHandlers, "onMeter" | "onEvent">,
) {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [cal, setCal] = useState(0);
  const [sampling, setSampling] = useState(false);
  const controller = useRef<VoiceController | null>(null);
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  }, [handlers]);
  const failed = status === "denied" || status === "refused" || status === "failed";

  async function sample(voice: VoiceController) {
    setSampling(true);
    try {
      await voice.calibrate(calibration[cal]);
      if (voice === controller.current) setCal((n) => n + 1);
    } catch {
      if (voice === controller.current) setStatus("failed");
    } finally {
      setSampling(false);
    }
  }

  function start() {
    if (controller.current && status === "calibrating" && cal < calibration.length) {
      void sample(controller.current);
      return;
    }
    if (!create || controller.current) return;
    setCal(0);
    const voice = create({
      onEvent: (event) => {
        if (voice === controller.current) latest.current.onEvent(event);
      },
      onMeter: (meter) => {
        if (voice === controller.current) latest.current.onMeter(meter);
      },
      onStatus: (value) => {
        if (voice === controller.current) setStatus(value === "idle" ? "failed" : value);
      },
    });
    controller.current = voice;
    setStatus("asking");
    void voice.start().catch(() => {
      if (controller.current === voice) setStatus("failed");
    });
  }

  useEffect(() => {
    const voice = controller.current;
    if (!voice || !turnId || status !== "ready") return;
    voice.beginTurn({ turnId, followUpGrab: true });
    return () => voice.endTurn();
  }, [status, turnId]);

  function release() {
    const voice = controller.current;
    controller.current = null;
    void voice?.stop();
  }
  function stop() {
    release();
    setStatus("idle");
    setSampling(false);
  }

  useEffect(() => {
    if (failed) release();
  }, [failed]);

  useEffect(() => release, []);

  const label = failed
    ? "Mic off · Retry"
    : status === "calibrating" && cal < calibration.length
      ? ["Stay quiet", "Whisper left or right", "Say forward or back", "Yell grab"][cal]
      : status === "idle" || status === "ready"
        ? "Yell"
        : status;
  return { status, failed, start, stop, label, sampling, skip: () => setStatus("ready") };
}
