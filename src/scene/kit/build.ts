import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type ColorRepresentation,
  type Material,
  type Object3D,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export type At = {
  p?: readonly [number, number, number];
  r?: readonly [number, number, number];
  s?: number | readonly [number, number, number];
};

const matrix = new Matrix4();
const quaternion = new Quaternion();
const pos = new Vector3();
const scl = new Vector3();
const euler = new Euler();
const tint = new Color();

export function transform({ p = [0, 0, 0], r = [0, 0, 0], s = 1 }: At, out = matrix) {
  pos.set(p[0], p[1], p[2]);
  euler.set(r[0], r[1], r[2]);
  if (typeof s === "number") scl.set(s, s, s);
  else scl.set(s[0], s[1], s[2]);
  return out.compose(pos, quaternion.setFromEuler(euler), scl);
}

/** Gathers painted parts that share a material and glues them into one mesh. */
export class Glue {
  private parts: BufferGeometry[] = [];

  add(geometry: BufferGeometry, color: ColorRepresentation | null, at: At = {}) {
    const part = new BufferGeometry();
    const srcPos = geometry.attributes.position!;
    const count = srcPos.count;
    part.setAttribute("position", srcPos.clone());
    if (geometry.attributes.normal) part.setAttribute("normal", geometry.attributes.normal.clone());
    if (geometry.index) {
      part.setIndex(geometry.index.clone());
    } else {
      const idx = count < 65536 ? new Uint16Array(count) : new Uint32Array(count);
      for (let i = 0; i < count; i++) idx[i] = i;
      part.setIndex(new BufferAttribute(idx, 1));
    }
    tint.set(color ?? "#fff");
    const tr = tint.r, tg = tint.g, tb = tint.b;
    const baked = geometry.attributes.color as BufferAttribute | undefined;
    const colors = new Float32Array(count * 3);
    if (baked) {
      for (let i = 0; i < count; i++) {
        colors[i * 3] = tr * baked.getX(i);
        colors[i * 3 + 1] = tg * baked.getY(i);
        colors[i * 3 + 2] = tb * baked.getZ(i);
      }
    } else {
      for (let i = 0; i < count; i++) {
        colors[i * 3] = tr;
        colors[i * 3 + 1] = tg;
        colors[i * 3 + 2] = tb;
      }
    }
    part.setAttribute("color", new BufferAttribute(colors, 3));
    part.applyMatrix4(transform(at));
    this.parts.push(part);
    return this;
  }

  geometry() {
    const merged = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    this.parts = [];
    return merged;
  }

  mesh(material: Material, shadow: "cast" | "receive" | "both" | "none" = "both") {
    return solid(this.geometry(), material, shadow);
  }
}

export function solid(
  geometry: BufferGeometry,
  material: Material,
  shadow: "cast" | "receive" | "both" | "none" = "both",
) {
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = shadow === "cast" || shadow === "both";
  mesh.receiveShadow = shadow === "receive" || shadow === "both";
  return mesh;
}

export const box = (w: number, h: number, d: number, round = 0.08, segments = 3) =>
  new RoundedBoxGeometry(w, h, d, segments, Math.min(round, w / 2.01, h / 2.01, d / 2.01));

export function group(...children: Object3D[]) {
  const g = new Group();
  if (children.length) g.add(...children);
  return g;
}

/** Frees geometry under a node. Materials belong to the studio. */
export function freeGeometry(root: Object3D) {
  root.traverse((node) => {
    const geometry = (node as Mesh).geometry as BufferGeometry | undefined;
    geometry?.dispose();
    (node as { dispose?: () => void }).dispose?.();
  });
}
