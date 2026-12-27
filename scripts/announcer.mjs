// Records the announcer once, with AssemblyAI text to speech. The game only plays the files.
// Run: ASSEMBLYAI_API_KEY="$(npx convex env get ASSEMBLYAI_API_KEY)" node scripts/announcer.mjs
// Needs ffmpeg. The word times it prints belong in src/sound/announcer.ts.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const key = process.env.ASSEMBLYAI_API_KEY;
if (!key) throw new Error("Set ASSEMBLYAI_API_KEY.");
const rate = 44100;
const samples = (ms) => Math.round((ms / 1000) * rate);

async function speak(text) {
  const response = await fetch("https://tts.us.assemblyai.com/v1/speech/events", {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice_id: "aai-brayden", language: "english", sample_rate: rate }),
  });
  if (!response.ok) throw new Error("Speech failed with status " + response.status);
  const chunks = [];
  let words = [];
  for (const block of (await response.text()).split(/\r?\n\r?\n/)) {
    const type = /^event: ?(.*)$/m.exec(block)?.[1];
    const data = /^data: ?(.*)$/m.exec(block)?.[1];
    if (!data) continue;
    if (type === "Error") throw new Error("Speech was cut short");
    if (type === "Audio") chunks.push(Buffer.from(JSON.parse(data).audio, "base64"));
    if (type === "WordBoundaries") words = JSON.parse(data).words;
  }
  const bytes = Buffer.concat(chunks);
  const pcm = Float32Array.from({ length: bytes.length >> 1 }, (_, i) => bytes.readInt16LE(i * 2) / 32768);
  return { pcm, words };
}

/** Where somebody speaks, in milliseconds. Pauses shorter than `gap` do not count. */
function spoken(pcm, gap) {
  const step = 5;
  const parts = [];
  for (let at = 0; samples(at + step) <= pcm.length; at += step) {
    const part = pcm.subarray(samples(at), samples(at + step));
    if (Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length) < 0.008) continue;
    const last = parts.at(-1);
    if (last && at - last.to < gap) last.to = at + step;
    else parts.push({ from: at, to: at + step });
  }
  return parts.filter((part) => part.to - part.from > 60);
}

function cut({ pcm }, { from, to }) {
  const clip = pcm.slice(samples(Math.max(0, from - 12)), samples(to + 60));
  const fade = samples(8);
  for (let i = 0; i < fade; i++) {
    clip[i] *= i / fade;
    clip[clip.length - 1 - i] *= i / fade;
  }
  return clip;
}

/** Puts words on exact beats, whatever pauses the voice took. */
function save(name, ms, parts) {
  const out = new Float32Array(samples(ms));
  for (const [at, clip] of parts) {
    if (samples(at) + clip.length > out.length) throw new Error(name + " is too long");
    clip.forEach((x, i) => (out[samples(at) + i] += x));
  }
  const peak = out.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  const file = fileURLToPath(new URL("../src/sound/clips/" + name + ".mp3", import.meta.url));
  execFileSync(
    "ffmpeg",
    ["-loglevel", "error", "-y", "-f", "f32le", "-ar", String(rate), "-ac", "1", "-i", "pipe:0",
      "-map_metadata", "-1", "-b:a", "80k", file],
    { input: Buffer.from(out.map((x) => (x / peak) * 0.7).buffer) },
  );
  console.log(name + ".mp3", ms + " ms");
}

const whole = (take) => {
  const parts = spoken(take.pcm, 100);
  return { from: parts[0].from, to: parts.at(-1).to };
};
const length = (take) => whole(take).to - whole(take).from;

/** No two takes have the same pace. Keep the first that fits. */
async function take(text, fits) {
  for (let i = 0; i < 8; i++) {
    const result = await speak(text);
    if (fits(result)) return result;
  }
  throw new Error("No take fits: " + text);
}
const separate = (result) => spoken(result.pcm, 100).length === 4;

const [brief, count, over, fifteen] = await Promise.all([
  take("Say left, right, front, back and GRAB to move your Santa! Good luck!", (t) => length(t) <= 3220),
  take("Three! Two! One! Go!", separate),
  take("Three! Two! One! Over!", (t) => spoken(t.pcm, 100).length > 1),
  // Never "left" while mics are open. It is a command.
  take("Fifteen seconds!", (t) => length(t) <= 1100),
]);
const [three, two, one, go] = spoken(count.pcm, 100).map((part) => cut(count, part));
const { from } = whole(brief);
console.log(brief.words.map(({ word, start }) => word + " " + Math.max(0, start - from)).join(", "));
save("intro", 5900, [[0, cut(brief, whole(brief))], [3300, three], [4000, two], [4700, one], [5400, go]]);
save("fifteen", 1200, [[0, cut(fifteen, whole(fifteen))]]);
save("over", 3600, [[0, three], [1000, two], [2000, one], [3000, cut(over, spoken(over.pcm, 100).at(-1))]]);
