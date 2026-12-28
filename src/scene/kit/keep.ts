import { BufferAttribute, BufferGeometry } from "three";
import { keepMade, openKept, pack, recordShape, takeKeptShape, unpack, warmSculptures } from "./sculptStore";

export { keepMade, openKept, pack, unpack, warmSculptures };

const PARTS = ["position", "normal", "color"] as const;

export function recall(key: string) {
  const shape = takeKeptShape(key);
  if (!shape) return;
  const geometry = new BufferGeometry();
  PARTS.forEach((part, i) => geometry.setAttribute(part, new BufferAttribute(shape.floats[i]!, 3)));
  const small = shape.floats[0]!.length / 3 < 65535;
  geometry.setIndex(new BufferAttribute(small ? Uint16Array.from(shape.index) : shape.index, 1));
  return geometry;
}

/** Copies a new sculpture, because its owner may still bend it. */
export function remember(key: string, geometry: BufferGeometry) {
  recordShape({
    key,
    floats: PARTS.map((part) => Float32Array.from(geometry.getAttribute(part).array)),
    index: Uint32Array.from(geometry.getIndex()!.array),
  });
}
