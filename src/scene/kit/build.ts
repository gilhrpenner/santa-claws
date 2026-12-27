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

export function transform({ p = [0, 0, 0], r = [0, 0, 0], s = 1 }: At, out = matrix) {
  const scale = typeof s === "number" ? [s, s, s] : s;
  return out.compose(
    new Vector3(...p),
    quaternion.setFromEuler(new Euler(...r)),
    new Vector3(scale[0], scale[1], scale[2]),
  );
}

/** Gathers painted parts that share a material and glues them into one mesh. */
export class Glue {
  private parts: BufferGeometry[] = [];

  add(geometry: BufferGeometry, color: ColorRepresentation | null, at: At = {}) {
    const part = geometry.index ? geometry.clone() : geometry.clone().setIndex(
      Array.from({ length: geometry.attributes.position!.count }, (_, i) => i),
    );
    for (const name of Object.keys(part.attributes))
      if (name !== "position" && name !== "normal" && name !== "color") part.deleteAttribute(name);
    const count = part.attributes.position!.count;
    const tint = new Color(color ?? "#fff");
    const baked = part.attributes.color as BufferAttribute | undefined;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tint.r * (baked ? baked.getX(i) : 1);
      colors[i * 3 + 1] = tint.g * (baked ? baked.getY(i) : 1);
      colors[i * 3 + 2] = tint.b * (baked ? baked.getZ(i) : 1);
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
