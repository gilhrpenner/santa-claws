// Helpers for scripts/anchor-rooms.ts. No network and no credentials in this file.

export const words = ["left", "right", "front", "back", "grab"] as const;
export type Spoken = (typeof words)[number];

export type Score = { seat: number; balls: number; cents: number; rank: number; winner: boolean };

/** Seat order may be different on each device. Never compare names or room codes. */
export function sameResults(boards: Score[][]) {
  if (boards.length !== 4) return false;
  const ordered = boards.map((board) => [...board].sort((a, b) => a.seat - b.seat));
  if (!ordered[0].some((r) => r.balls > 0)) return false;
  return ordered.every((board) =>
    board.length === 4 && board.every(({ seat, balls, cents, rank, winner }, i) => {
      const ahead = board.filter((r) =>
        r.balls > balls || (r.balls === balls && r.cents > cents));
      return Number.isInteger(seat) && (!i || seat !== board[i - 1].seat) &&
        Number.isInteger(balls) && balls >= 0 && Number.isInteger(cents) && cents >= 0 &&
        (balls === 0) === (cents === 0) && rank === 1 + ahead.length && winner === (rank === 1) &&
        seat === ordered[0][i].seat && balls === ordered[0][i].balls && cents === ordered[0][i].cents;
    }));
}

/** No video, no console or network log, no saved profile, and hard limits on time and spend. */
export function sessionRequest() {
  return {
    session: {
      tags: ["santa-claws-test"],
      recording: { active: false },
      timeout: { max_duration: 8, idle_timeout: 1 },
      credit_limit: 0.25,
    },
    browser: {
      tracing: { active: false, snapshots: false },
      adblock: { active: false },
      popup_blocker: { active: false },
      viewport: { width: 1280, height: 800 },
    },
  };
}

/** Playwright and fetch errors can quote a CDP or socket URL, a room link or a key. */
export function redact(value: unknown) {
  const text = value instanceof Error ? value.message : String(value);
  return text
    .split("\n")[0]
    .replace(/[a-z]+:\/\/\S+/gi, "<url>")
    .replace(/[A-Za-z0-9_-]{16,}/g, "<redacted>")
    .replace(/\b(room=)\w+/gi, "$1<redacted>")
    .slice(0, 200);
}

export type Clips = Record<Spoken, string>;
export type TestMic = {
  say: (word: Spoken, gain: number) => number;
  clock: () => number;
  loudness: () => number;
};
/** Only counters, never names or overlay text. */
export type Seen = {
  warm: boolean[];
  attempts: number;
  heat: number[];
  maxBalls: number;
  leaked: boolean;
};

/**
 * Runs in the page before the app. Replaces the capture device only: the app still builds its own
 * AudioContext, worklet, loudness gate and recognition socket on the stream it gets.
 */
export function installMic(clips: Clips) {
  if (window.top !== window) return;
  try {
    localStorage.setItem("santa-claws.muted", "1");
  } catch {
    return; // about:blank
  }
  let context: AudioContext | undefined;
  let output: MediaStreamAudioDestinationNode;
  let analyser: AnalyserNode;
  const buffers = new Map<string, { buffer: AudioBuffer; scale: number }>();

  navigator.mediaDevices.getUserMedia = async () => {
    void context?.close();
    const audio = (context = new AudioContext());
    await audio.resume();
    // Never connected to audio.destination, so the test makes no sound anywhere.
    output = audio.createMediaStreamDestination();
    analyser = audio.createAnalyser();
    // A faint room tone, about -65 dBFS. A real mic is never digitally silent.
    const room = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
    const samples = room.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * 0.001;
    const tone = audio.createBufferSource();
    tone.buffer = room;
    tone.loop = true;
    tone.connect(output);
    tone.start();
    for (const [word, clip] of Object.entries(clips)) {
      const bytes = Uint8Array.from(atob(clip), (c) => c.charCodeAt(0));
      const buffer = await audio.decodeAudioData(bytes.buffer);
      // Bring every word's loudest 20 ms to -13 dBFS, so gain alone sets how hard it is yelled.
      const data = buffer.getChannelData(0);
      const size = Math.round(buffer.sampleRate / 50);
      let peak = 1e-6;
      for (let at = 0; at + size <= data.length; at += size) {
        let energy = 0;
        for (let i = at; i < at + size; i++) energy += data[i] * data[i];
        peak = Math.max(peak, Math.sqrt(energy / size));
      }
      buffers.set(word, { buffer, scale: 10 ** (-13 / 20) / peak });
    }
    return output.stream;
  };

  const mic: TestMic = {
    say(word, gain) {
      const { buffer, scale } = buffers.get(word)!;
      const source = context!.createBufferSource();
      const volume = context!.createGain();
      source.buffer = buffer;
      volume.gain.value = gain * scale;
      source.connect(volume);
      volume.connect(output);
      volume.connect(analyser);
      source.start();
      return buffer.duration * 1000;
    },
    clock: () => context?.currentTime ?? 0,
    loudness() {
      const data = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      return Math.max(...data.map(Math.abs));
    },
  };
  const seen: Seen = { warm: [], attempts: 0, heat: [], maxBalls: 0, leaked: false };
  let previous = "";
  const counted = new WeakSet<Element>();
  Object.assign(window, { anchorMic: mic, anchorSeen: seen });

  setInterval(() => {
    document.querySelectorAll(".warm-up li").forEach((item, i) => {
      seen.warm[i] ||= item.hasAttribute("data-heard");
    });
    const phase = document.querySelector("[data-race-phase]")?.getAttribute("data-race-phase");
    if (!phase) return;
    if (phase === "plunging" && phase !== previous) seen.attempts++;
    previous = phase;
    if (phase !== "aiming") return;
    const rows = document.querySelectorAll<HTMLElement>("[data-race-seat][data-balls]");
    let total = 0;
    rows.forEach((row) => {
      total += Number(row.dataset.balls);
      if (row.hasAttribute("data-cents")) seen.leaked = true;
    });
    seen.maxBalls = Math.max(seen.maxBalls, total);
    document.querySelectorAll<HTMLElement>(".heard b[data-heat]").forEach((badge) => {
      if (counted.has(badge)) return;
      counted.add(badge);
      seen.heat.push(["green", "yellow", "orange", "red"].indexOf(badge.dataset.heat ?? ""));
    });
  }, 40);
}
