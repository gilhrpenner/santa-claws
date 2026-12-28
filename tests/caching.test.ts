import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { afterEach, expect, test, vi } from "vitest";
import { openModel, preloadModel, start } from "../src/scene/model";
import { pack, unpack } from "../src/scene/kit/keep";
import worker from "../worker";

afterEach(() => vi.unstubAllGlobals());

test("only files with changing addresses are kept for good, never the page", async () => {
  const text = await readFile("public/_headers", "utf8");
  const rules = [...text.matchAll(/^(\/\S*)\n\s+Cache-Control: (.+)$/gm)].map(([, path, value]) => [path, value]);
  expect(rules.filter(([, value]) => value!.includes("immutable")).map(([path]) => path)).toEqual([
    "/assets/*", "/partners/*",
  ]);
  for (const [path] of rules) {
    const matches = new RegExp("^" + path!.replaceAll(".", "\\.").replaceAll("*", ".*") + "$");
    for (const page of ["/", "/index.html", "/callback", "/Santa.glb"]) expect(page).not.toMatch(matches);
  }
});

test("a missing file is a 404 that nobody keeps, and any other address is the page", async () => {
  const fetch = vi.fn<(request: Request) => Promise<Response>>(async () => new Response("page"));
  const ask = (path: string) => worker.fetch(new Request("https://game.test" + path), { ASSETS: { fetch } });
  for (const path of ["/assets/GameScene-abcdefgh.js", "/partners/nobody.svg", "/video/old.mp4?v=1"]) {
    const response = await ask(path);
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
  expect(fetch).not.toHaveBeenCalled();
  expect(await (await ask("/callback?code=1")).text()).toBe("page");
  expect(fetch.mock.calls[0]![0].url).toBe("https://game.test/");
});

test("models arrive packed, byte for byte, and fall back to the original file", async () => {
  const model = await readFile("public/Santa.glb");
  const small = "assets/Santa-12345678.bin";
  let packed = new Response(gzipSync(model));
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return url.endsWith(".bin") ? packed : new Response(new Uint8Array(model));
  });
  expect(Buffer.from(await start("Santa", small).bytes).equals(model)).toBe(true);
  expect(asked).toEqual(["/" + small]);

  for (const broken of [new Response("Not found", { status: 404 }), new Response("<!doctype html>")]) {
    packed = broken;
    asked.length = 0;
    expect(Buffer.from(await start("Santa", small).bytes).equals(model)).toBe(true);
    expect(asked).toEqual(["/" + small, "/Santa.glb"]);
  }

  // The scene takes over the early download instead of starting another.
  asked.length = 0;
  preloadModel("Santa");
  await openModel("Santa").bytes;
  expect(asked).toHaveLength(1);
});

test("kept sculptures come back exactly, and a cut-off file is refused", async () => {
  const shape = (key: string, points: number) => ({
    key,
    floats: [0, 1, 2].map((n) => Float32Array.from({ length: points * 3 }, (_, i) => Math.sin(i + n))),
    index: Uint32Array.from({ length: points * 2 }, (_, i) => i % points),
  });
  const shapes = [shape("roof", 7), shape("snowman, slightly longer", 12)];
  const bytes = await pack(shapes).arrayBuffer();
  expect(unpack(bytes)).toEqual(shapes);
  expect(() => unpack(bytes.slice(0, -8))).toThrow();
});

test("a stalled worker cannot block scenery construction indefinitely", async () => {
  const { warmSculptures } = await import("../src/scene/kit/sculptStore");
  const terminate = vi.fn();
  vi.stubGlobal("Worker", class {
    postMessage() {}
    terminate = terminate;
  });
  vi.useFakeTimers();
  try {
    const startup = warmSculptures("high");
    await vi.advanceTimersByTimeAsync(2500);
    await startup;
    expect(terminate.mock.calls.length).toBeGreaterThanOrEqual(2);
  } finally {
    vi.useRealTimers();
  }
});
