import { sentryVitePlugin } from "@sentry/bundler-plugins/vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";

// The bundler plugin requires a token to upload. The CLI can use its own
// login. Stage only generated JS/map pairs and never publish maps to dist.
function uploadWithCli(env: Record<string, string>): Plugin {
  return {
    name: "sentry-cli-upload",
    enforce: "post",
    generateBundle(_, bundle, isWrite) {
      if (!isWrite) return;
      const directory = mkdtempSync(join(tmpdir(), "santa-claws-maps-"));
      try {
        for (const [name, map] of Object.entries(bundle)) {
          if (map.type !== "asset" || !name.endsWith(".map")) continue;
          delete bundle[name];
          const chunk = bundle[name.slice(0, -4)];
          if (chunk?.type !== "chunk") continue;
          writeFileSync(join(directory, basename(chunk.fileName)), chunk.code);
          writeFileSync(join(directory, basename(name)), map.source);
        }
        execFileSync(env.SENTRY_CLI_PATH || "sentry", [
          "sourcemap", "upload", directory, "--url-prefix", "~/assets",
          ...(env.SENTRY_RELEASE ? ["--release", env.SENTRY_RELEASE] : []),
        ], {
          env: { ...process.env, SENTRY_ORG: env.SENTRY_ORG, SENTRY_PROJECT: env.SENTRY_PROJECT },
          stdio: ["ignore", "inherit", "inherit"],
        });
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "SENTRY_");
  const viaCli = !env.SENTRY_AUTH_TOKEN && env.SENTRY_UPLOAD_SOURCEMAPS === "1";
  const upload = command === "build" && (!!env.SENTRY_AUTH_TOKEN || viaCli);
  if (upload && (!env.SENTRY_ORG || !env.SENTRY_PROJECT)) {
    throw new Error("Set SENTRY_ORG and SENTRY_PROJECT for source map uploads.");
  }
  return {
    plugins: [
      react(),
      upload &&
        sentryVitePlugin({
          authToken: env.SENTRY_AUTH_TOKEN,
          org: env.SENTRY_ORG,
          project: env.SENTRY_PROJECT,
          release: {
            name: env.SENTRY_RELEASE || undefined,
            create: !viaCli,
            finalize: !viaCli,
            setCommits: false,
            deploy: false,
          },
          sourcemaps: { injectDebugIds: true, upload: !viaCli, delete: !viaCli },
          // In local mode the CLI reports the upload and our hook removes the maps.
          silent: viaCli,
          telemetry: false,
        }),
      upload && viaCli && uploadWithCli(env),
    ],
  };
});
