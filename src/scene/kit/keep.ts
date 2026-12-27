import { BufferAttribute, BufferGeometry } from "three";

/**
 * Sculptures come out the same on every visit, and are the slowest part of building the machine.
 * So the browser keeps them. The name of this file's chunk contains a hash of the code, so a
 * deploy that could change a shape never finds an old one.
 */
const STORE = "santa-claws-sculptures";
const chunk = import.meta.env.PROD ? new URL(import.meta.url).pathname : null;
const address = (set: string) => `${chunk}?sculptures=${set}`;

type Shape = { key: string; floats: Float32Array<ArrayBuffer>[]; index: Uint32Array<ArrayBuffer> };
const PARTS = ["position", "normal", "color"] as const;

const kept = new Map<string, Shape>();
let made: Shape[] = [];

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

/** Fetches the sculptures of an earlier visit. Never fails and never takes long. */
export async function openKept(set: string) {
  if (!chunk || typeof caches === "undefined") return;
  const load = async () => {
    const response = await caches.match(address(set), { cacheName: STORE });
    if (response) for (const shape of unpack(await response.arrayBuffer())) kept.set(shape.key, shape);
  };
  // Without storage, or with a broken file, they are simply made again.
  await Promise.race([load().catch(() => kept.clear()), new Promise((done) => setTimeout(done, 250))]);
}

export function recall(key: string) {
  const shape = kept.get(key);
  if (!shape) return;
  kept.delete(key);
  const geometry = new BufferGeometry();
  PARTS.forEach((part, i) => geometry.setAttribute(part, new BufferAttribute(shape.floats[i]!, 3)));
  const small = shape.floats[0]!.length / 3 < 65535;
  geometry.setIndex(new BufferAttribute(small ? Uint16Array.from(shape.index) : shape.index, 1));
  return geometry;
}

/** Copies a new sculpture, because its owner may still bend it. */
export function remember(key: string, geometry: BufferGeometry) {
  if (!chunk) return;
  made.push({
    key,
    floats: PARTS.map((part) => Float32Array.from(geometry.getAttribute(part).array)),
    index: Uint32Array.from(geometry.getIndex()!.array),
  });
}

/** Saves what this visit had to make, in place of what older builds left. */
export async function keepMade(set: string) {
  const shapes = made;
  made = [];
  if (!shapes.length || typeof caches === "undefined") return;
  try {
    const store = await caches.open(STORE);
    for (const old of await store.keys()) if (new URL(old.url).pathname !== chunk) await store.delete(old);
    await store.put(address(set), new Response(pack(shapes)));
  } catch {
    /* Storage blocked or full. */
  }
}
