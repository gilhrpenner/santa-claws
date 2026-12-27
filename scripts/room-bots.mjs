import { loadEnv, runnerImport } from "vite";

const env = loadEnv("development", process.cwd(), ["CONVEX_DEPLOYMENT", "VITE_CONVEX_URL"]);
const url = env.VITE_CONVEX_URL;
if (!env.CONVEX_DEPLOYMENT?.startsWith("anonymous:") || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) {
  throw new Error("Bots require a local anonymous Convex.");
}
const {
  module: { runBots },
} = await runnerImport("./tests/roomBots.ts", { configFile: false });
await runBots(url, ...process.argv.slice(2));
