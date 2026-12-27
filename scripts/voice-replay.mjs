import { buffer } from "node:stream/consumers";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { runnerImport } from "vite";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    levels: { type: "string" }, labels: { type: "string" }, delay: { type: "string", default: "0" },
    endpoints: { type: "string", default: "500,700,1200" }, saboteur: { type: "boolean" },
  },
});
if (positionals.length !== 1) {
  console.error("Usage: node scripts/voice-replay.mjs clip.wav [--levels=-65,-48,-30,-12] [--labels file.json] [--delay 200] [--endpoints 500,700,1200] [--saboteur]");
  process.exit(1);
}

async function compare() {
  const wav = positionals[0] === "-" ? await buffer(process.stdin) : await readFile(positionals[0]);
  const levels = values.levels?.split(",").map(Number);
  const endpoints = values.endpoints.split(",").map(Number);
  const delayMs = Number(values.delay);
  const words = values.labels ? JSON.parse(await readFile(values.labels, "utf8")) : [];
  if ((levels && (levels.length !== 4 || levels.some(n => !Number.isFinite(n)))) ||
      endpoints.some(n => !Number.isFinite(n) || n < 20) || !Number.isFinite(delayMs) || delayMs < 0 ||
      !Array.isArray(words) || words.some(w => !Number.isFinite(w.at) || !["left", "right", "forward", "back", "grab"].includes(w.word))) {
    throw new Error();
  }
  const calibration = levels && { room: levels[0], whisper: levels[1], talk: levels[2], scream: levels[3] };
  const { module: { replay } } = await runnerImport("./src/voice/replay.ts", { configFile: false });
  console.log("Offline timing only. Command counts come from optional hand labels.");
  console.table(endpoints.map(endpointMs => {
    const result = replay(wav, { endpointMs, words, calibration, delayMs, saboteur: values.saboteur });
    return { ...result, endpoints: result.endpoints.join(", ") };
  }));
}

compare().catch(() => {
  console.error("Check the PCM16 WAV, replay options and optional labels.");
  process.exitCode = 1;
});
