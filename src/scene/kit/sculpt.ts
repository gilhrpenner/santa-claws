import { BufferAttribute, BufferGeometry } from "three";
import { recall, remember } from "./keep";
import {
  ball,
  block,
  drum,
  ring,
  sculptKey,
  sculptRaw,
  stick,
  type Lump,
  type RawGeometry,
  type SculptOptions,
  type Sdf,
  type V3,
} from "./sculptCore";
import { buildRecipe, type SculptureName } from "./sculptRecipes";

export { ball, block, drum, ring, stick, type Lump, type Sdf, type V3 };

function toBufferGeometry(raw: RawGeometry) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(raw.position, 3));
  geometry.setAttribute("normal", new BufferAttribute(raw.normal, 3));
  geometry.setAttribute("color", new BufferAttribute(raw.color, 3));
  const small = raw.position.length / 3 < 65535;
  geometry.setIndex(new BufferAttribute(small ? Uint16Array.from(raw.index) : raw.index, 1));
  return geometry;
}

export function sculpt(lumps: Lump[], options: SculptOptions): BufferGeometry {
  const key = sculptKey(options, lumps.length);
  const kept = recall(key);
  if (kept) return kept;
  const geometry = toBufferGeometry(sculptRaw(lumps, options));
  remember(key, geometry);
  return geometry;
}

/** Recalls a pre-warmed (worker or cached) static sculpture, falling back to synchronous sculpt. */
export function sculptNamed(name: SculptureName, fine: boolean): BufferGeometry {
  const { key, lumps, options } = buildRecipe(name, fine);
  const kept = recall(key);
  if (kept) return kept;
  const geometry = toBufferGeometry(sculptRaw(lumps, options));
  remember(key, geometry);
  return geometry;
}
