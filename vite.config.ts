import { sentryVitePlugin } from "@sentry/bundler-plugins/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "SENTRY_");
  return {
    plugins: [
      react(),
      command === "build" &&
        !!env.SENTRY_AUTH_TOKEN &&
        sentryVitePlugin({
          authToken: env.SENTRY_AUTH_TOKEN,
          org: env.SENTRY_ORG,
          project: env.SENTRY_PROJECT,
          release: { name: env.SENTRY_RELEASE, setCommits: false, deploy: false },
          sourcemaps: { delete: true },
          telemetry: false,
        }),
    ],
  };
});
