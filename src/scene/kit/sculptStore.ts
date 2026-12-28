import type { SculptureName } from "./sculptRecipes";

/**
 * Pure binary cache and parallel Web Worker pool for static sculptures (zero Three.js imports,
 * so SceneLoader can kick off cold sculpting in parallel with bundle downloads).
 */
declare const SCULPT_VERSION: string | undefined;

const STORE = "santa-claws-sculptures";
const HINT = "santa-claws.sculptures";
const version = typeof SCULPT_VERSION === "string" && SCULPT_VERSION ? SCULPT_VERSION : null;
const address = (set: string) => `/__sculptures/${version}?set=${set}`;

export type Shape = {
  key: string;
  floats: Float32Array<ArrayBuffer>[];
  index: Uint32Array<ArrayBuffer>;
};
const PARTS = ["position", "normal", "color"] as const;

const kept = new Map<string, Shape>();
let made: Shape[] = [];
const inflight = new Map<string, Promise<void>>();

/** A list of keys and sizes, padded so that the numbers after it are aligned. */
export function pack(shapes: Shape[]) {
  const list = JSON.stringify(shapes.map(({ key, floats, index }) => [key, floats[0]!.length, index.length]));
  const text = new TextEncoder().encode(list.padEnd(Math.ceil(list.length / 4) * 4));
  return new Blob([new Uint32Array([text.length]), text, ...shapes.flatMap(({ floats, index }) => [...floats, index])]);
}

export function unpack(buffer: ArrayBuffer): Shape[] {
  const length = new Uint32Array(buffer, 0, 1)[0]!;
  const list: [string, number, number][] = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
  let at = 4 + length;
  const next = (size: number) => (at += size * 4) - size * 4;
  return list.map(([key, size, corners]) => ({
    key,
    floats: PARTS.map(() => new Float32Array(buffer, next(size), size)),
    index: new Uint32Array(buffer, next(corners), corners),
  }));
}

function hasCachedHint(set: string) {
  if (!version) return false;
  try {
    return localStorage.getItem(HINT) === `${version}:${set}`;
  } catch {
    return false;
  }
}

function saveCachedHint(set: string) {
  if (!version) return;
  try {
    localStorage.setItem(HINT, `${version}:${set}`);
  } catch {
    /* Storage blocked. */
  }
}

/** Fetches the sculptures of an earlier visit. Never fails and never takes long. */
export async function openKept(set: string): Promise<boolean> {
  if (!version || typeof caches === "undefined") return false;
  let found = false;
  const load = async () => {
    const response = await caches.match(address(set), { cacheName: STORE });
    if (!response) return;
    const shapes = unpack(await response.arrayBuffer());
    if (!shapes.length) return;
    for (const shape of shapes) kept.set(shape.key, shape);
    found = true;
  };
  await Promise.race([load().catch(() => kept.clear()), new Promise((done) => setTimeout(done, 250))]);
  return found;
}

function runWorkers(fine: boolean): Promise<void> {
  if (typeof Worker === "undefined") return Promise.resolve();
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  // Balanced by measured cost: roofSnow (~50% of work) gets its own worker.
  const buckets: SculptureName[][] =
    cores >= 4
      ? [["roofSnow"], ["snowman", "trousers", "shelfDrifts"], ["pine", "wreath", "drift"]]
      : [["roofSnow"], ["snowman", "pine", "wreath", "drift", "trousers", "shelfDrifts"]];

  type WorkerOut = {
    key: string;
    position: Float32Array<ArrayBuffer>;
    normal: Float32Array<ArrayBuffer>;
    color: Float32Array<ArrayBuffer>;
    index: Uint32Array<ArrayBuffer>;
  }[];

  const tasks = buckets.map(
    (names) =>
      new Promise<void>((resolve) => {
        let worker: Worker;
        try {
          worker = new Worker(new URL("./sculptWorker.ts", import.meta.url), { type: "module" });
        } catch {
          resolve();
          return;
        }
        const done = () => {
          clearTimeout(deadline);
          worker.terminate();
          resolve();
        };
        // If a worker stalls, sculptNamed builds the missing shapes on demand.
        const deadline = setTimeout(done, 2500);
        worker.onmessageerror = done;
        worker.onmessage = ({ data }: MessageEvent<WorkerOut>) => {
          for (const item of data) {
            const shape: Shape = {
              key: item.key,
              floats: [item.position, item.normal, item.color],
              index: item.index,
            };
            kept.set(item.key, shape);
            if (version) made.push(shape);
          }
          done();
        };
        worker.onerror = done;
        try {
          worker.postMessage({ names, fine });
        } catch {
          done();
        }
      }),
  );
  return Promise.all(tasks).then(() => {});
}

/**
 * Starts loading cached sculptures (warm visit) or computing them in parallel Web Workers
 * (cold visit). Safe to call early in SceneLoader and await again in GameScene.
 */
export function warmSculptures(set: "high" | "low"): Promise<void> {
  const existing = inflight.get(set);
  if (existing) return existing;
  const fine = set === "high";
  const job = (async () => {
    // On a cold visit, skip the ~9 ms Cache Storage miss and launch workers immediately.
    if (hasCachedHint(set) && (await openKept(set))) return;
    await runWorkers(fine);
  })().catch(() => {});
  inflight.set(set, job);
  return job;
}

export function takeKeptShape(key: string): Shape | undefined {
  const shape = kept.get(key);
  if (!shape) return;
  kept.delete(key);
  return shape;
}

export function recordShape(shape: Shape) {
  if (!version) return;
  made.push(shape);
}

/** Saves what this visit had to make, in place of what older builds left. */
export async function keepMade(set: string) {
  const shapes = made;
  made = [];
  if (!version || !shapes.length || typeof caches === "undefined") return;
  try {
    const store = await caches.open(STORE);
    const keepUrl = new URL(address(set), location.origin).pathname;
    for (const old of await store.keys()) {
      if (new URL(old.url).pathname !== keepUrl) await store.delete(old);
    }
    await store.put(address(set), new Response(pack(shapes)));
    saveCachedHint(set);
  } catch {
    /* Storage blocked or full. */
  }
}
