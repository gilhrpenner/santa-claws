import type { useVoice } from "./useVoice";
import { VoiceWarmUp } from "./VoiceWarmUp";

export function MicNote() {
  return (
    <p className="mic-note">
      Mic required. AssemblyAI recognizes your commands. We don’t save audio.
    </p>
  );
}

const problems = {
  denied: "Allow microphone access for this site in your browser settings, then retry.",
  refused: "Voice recognition is unavailable. Try again in a moment.",
  failed: "Check your mic, browser permission and connection, then retry.",
};

export function MicPrompt({
  voice,
  label,
  onStart = () => voice.start(),
  disabled,
  paused,
}: {
  voice: ReturnType<typeof useVoice>;
  label?: string;
  onStart?: () => void;
  disabled?: boolean;
  paused?: boolean;
}) {
  const status = voice.status;
  if (voice.warming) return <VoiceWarmUp voice={voice} paused={paused} />;
  return (
    <>
      {(status === "denied" || status === "refused" || status === "failed") && (
        <p className="mic-note" role="alert">
          {problems[status]}
        </p>
      )}
      <button className="ribbon-button" disabled={disabled || voice.pending} onClick={onStart}>
        {status === "idle" && label ? label : voice.label}
      </button>
    </>
  );
}
