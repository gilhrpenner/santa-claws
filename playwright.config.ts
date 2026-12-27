import { defineConfig } from "@playwright/test";

const port = Number(process.env.PLAYWRIGHT_PORT ?? 4173);
const baseURL = "http://127.0.0.1:" + port;

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  use: { baseURL },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: {
    command: "npm run dev -- --bypass-lock --host 127.0.0.1 --strictPort --port " + port,
    url: baseURL,
    env: { VITE_PLAYWRIGHT_SILENT: "1", VITE_SENTRY_DSN: "", VITE_CONVEX_URL: "", VITE_WORKOS_CLIENT_ID: "" },
    timeout: 30_000,
  },
});
