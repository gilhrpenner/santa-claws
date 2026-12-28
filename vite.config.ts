import { sentryVitePlugin } from "@sentry/bundler-plugins/vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { gzipSync } from "node:zlib";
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

const hashed = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex").slice(0, 8);

// Browsers keep nearly everything but the page, so each address must follow its contents.
// src/files.ts adds these versions to files in public/. Cloudflare also sends .glb files
// uncompressed, so src/scene/model.ts unpacks a gzip copy. The bytes inside never change.
function lastingFiles(): Plugin {
  const root = join(import.meta.dirname, "public");
  const versions = Object.fromEntries(
    ["partners", "video"].flatMap((folder) =>
      readdirSync(join(root, folder)).map((name) => [
        `/${folder}/${name}`,
        hashed(readFileSync(join(root, folder, name))),
      ]),
    ),
  );
  const sculptVersion = hashed(
    Buffer.concat([
      readFileSync(join(import.meta.dirname, "src/scene/kit/sculptCore.ts")),
      readFileSync(join(import.meta.dirname, "src/scene/kit/sculptRecipes.ts")),
    ]),
  );
  const models = ["Santa", "Grinch"].map((name) => {
    const source = gzipSync(readFileSync(join(root, name + ".glb")), { level: 9 });
    return { name, source, fileName: `assets/${name}-${hashed(source)}.bin` };
  });
  const santaFile = models.find(({ name }) => name === "Santa")!.fileName;
  return {
    name: "lasting-files",
    config: () => ({
      define: {
        PUBLIC_VERSIONS: JSON.stringify(versions),
        SCULPT_VERSION: JSON.stringify(sculptVersion),
        "import.meta.env.PACKED_MODELS": JSON.stringify(
          Object.fromEntries(models.map(({ name, fileName }) => [name, fileName])),
        ),
      },
    }),
    generateBundle() {
      for (const { fileName, source } of models) this.emitFile({ type: "asset", fileName, source });
    },
    transformIndexHtml(html, ctx) {
      if (!ctx.bundle) return html;
      const chunks = Object.values(ctx.bundle).filter((item) => item.type === "chunk");
      const entryFiles = new Set(chunks.filter((c) => c.isEntry).map((c) => c.fileName));
      const sceneChunk = chunks.find((c) => c.name === "GameScene");
      const finishChunk = chunks.find((c) => c.name === "Finish");
      const workerAsset = Object.keys(ctx.bundle).find((k) => /^assets\/sculptWorker-.*\.js$/.test(k));
      const baseJs = new Set<string>();
      if (sceneChunk) {
        baseJs.add("/" + sceneChunk.fileName);
        for (const imp of sceneChunk.imports) {
          if (!entryFiles.has(imp)) baseJs.add("/" + imp);
        }
      }
      if (workerAsset) baseJs.add("/" + workerAsset);
      const highJs = new Set<string>();
      if (finishChunk) {
        if (!baseJs.has("/" + finishChunk.fileName)) highJs.add("/" + finishChunk.fileName);
        for (const imp of finishChunk.imports) {
          if (!entryFiles.has(imp) && !baseJs.has("/" + imp)) highJs.add("/" + imp);
        }
      }
      // Start fetching 3D bundles and Santa in parallel with index.js on WebGL2 visits,
      // while leaving ?view=flat, ?demo=*, non-WebGL browsers and mobile Finish completely untouched.
      const boot = [
        "(()=>{",
        "var q=new URLSearchParams(location.search);",
        'if(q.get("view")==="flat"||q.has("demo"))return;',
        'try{var g=document.createElement("canvas").getContext("webgl2");if(!g)return;var d=g.getExtension("WEBGL_debug_renderer_info");window.__scSoftware=!!d&&/swiftshader|llvmpipe|softpipe/i.test(g.getParameter(d.UNMASKED_RENDERER_WEBGL));g.getExtension("WEBGL_lose_context")?.loseContext();window.__scWebgl2=true;}catch{return;}',
        'var a=function(r,h,s){var l=document.createElement("link");l.rel=r;l.href=h;l.crossOrigin="";if(s)l.as=s;document.head.appendChild(l);};',
        `for(var u of ${JSON.stringify([...baseJs])})a("modulepreload",u);`,
        `if(!window.__scSoftware&&!matchMedia("(pointer: coarse), (max-width: 760px)").matches)for(var u of ${JSON.stringify([...highJs])})a("modulepreload",u);`,
        `a("preload",${JSON.stringify("/" + santaFile)},"fetch");`,
        "})();",
      ].join("");
      return {
        html,
        tags: [{ tag: "script", children: boot, injectTo: "head-prepend" }],
      };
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
      command === "build" && lastingFiles(),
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
