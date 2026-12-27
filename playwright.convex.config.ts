import { defineConfig } from "@playwright/test";
import { loadEnv } from "vite";

const env = loadEnv("development", process.cwd(), ["CONVEX_DEPLOYMENT", "VITE_CONVEX_URL"]);
if (
  !env.CONVEX_DEPLOYMENT?.startsWith("anonymous:") ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(env.VITE_CONVEX_URL)
) {
  throw new Error("Start a local anonymous Convex with npm run dev:convex first");
}
const port = Number(process.env.PLAYWRIGHT_PORT ?? 4396);
const baseURL = "http://127.0.0.1:" + port;

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.convex.e2e.ts",
  workers: 1,
  outputDir: "test-results/convex",
  use: { baseURL, browserName: "chromium", trace: "off", video: "off", screenshot: "off" },
  webServer: {
    command: "npm run dev -- --bypass-lock --host 127.0.0.1 --strictPort --port " + port,
    url: baseURL,
    env: { VITE_PLAYWRIGHT_SILENT: "1", VITE_SENTRY_DSN: "", VITE_CONVEX_URL: env.VITE_CONVEX_URL, VITE_WORKOS_CLIENT_ID: "client_test" },
    timeout: 30_000,
  },
});
