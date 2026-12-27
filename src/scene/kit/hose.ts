import { BufferAttribute, BufferGeometry, Mesh, Vector3, type Material } from "three";

const tangent = new Vector3();
const side = new Vector3();
const up = new Vector3();
const point = new Vector3();

/** Rubber-hose limb: a tube along a bezier curve, reshaped on the CPU each frame. */
export class Hose {
  readonly mesh: Mesh<BufferGeometry, Material>;
  readonly a = new Vector3();
  readonly b = new Vector3();
  readonly c = new Vector3();
  readonly d = new Vector3();
  /** Direction the curve leaves its far end, for aligning a hand, boot or bobble. */
  readonly end = new Vector3(0, -1, 0);
  thickness = 1;

  constructor(
    material: Material,
    private radius: (t: number) => number,
    private rings = 12,
    private sides = 12,
    length = 1,
  ) {
    const count = (rings + 1) * (sides + 1);
    const geometry = new BufferGeometry();
    const rest = new Float32Array(count * 3);
    const color = new Float32Array(count * 3).fill(1);
    const index: number[] = [];
    for (let i = 0; i <= rings; i++)
      for (let j = 0; j <= sides; j++) {
        const angle = (j / sides) * Math.PI * 2;
        const r = radius(i / rings);
        rest.set([Math.sin(angle) * r, (i / rings) * length, Math.cos(angle) * r], (i * (sides + 1) + j) * 3);
        if (i < rings && j < sides) {
          const p = i * (sides + 1) + j;
          const q = p + sides + 1;
          index.push(p, q, p + 1, p + 1, q, q + 1);
        }
      }
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3).setUsage(35048));
    geometry.setAttribute("normal", new BufferAttribute(new Float32Array(count * 3), 3).setUsage(35048));
    geometry.setAttribute("rest", new BufferAttribute(rest, 3));
    geometry.setAttribute("color", new BufferAttribute(color, 3));
    geometry.setIndex(index);
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
  }

  at(t: number, out: Vector3) {
    const u = 1 - t;
    const { a, b, c, d } = this;
    return out
      .set(0, 0, 0)
      .addScaledVector(a, u * u * u)
      .addScaledVector(b, 3 * u * u * t)
      .addScaledVector(c, 3 * u * t * t)
      .addScaledVector(d, t * t * t);
  }

  update() {
    const { a, b, c, d, rings, sides } = this;
    const position = this.mesh.geometry.attributes.position as BufferAttribute;
    const normal = this.mesh.geometry.attributes.normal as BufferAttribute;
    const p = position.array as Float32Array;
    const n = normal.array as Float32Array;
    up.set(0, 0, 1);
    for (let i = 0; i <= rings; i++) {
      const t = i / rings;
      const u = 1 - t;
      this.at(t, point);
      tangent
        .set(0, 0, 0)
        .addScaledVector(a, -u * u)
        .addScaledVector(b, u * u - 2 * u * t)
        .addScaledVector(c, 2 * u * t - t * t)
        .addScaledVector(d, t * t);
      if (tangent.lengthSq() < 1e-8) tangent.set(0, -1, 0);
      tangent.normalize();
      side.crossVectors(up, tangent);
      if (side.lengthSq() < 1e-5) side.set(1, 0, 0);
      side.normalize();
      up.crossVectors(tangent, side).normalize();
      const r = this.radius(t) * this.thickness;
      for (let j = 0; j <= sides; j++) {
        const angle = (j / sides) * Math.PI * 2;
        const s = Math.sin(angle);
        const k = Math.cos(angle);
        const nx = side.x * s + up.x * k;
        const ny = side.y * s + up.y * k;
        const nz = side.z * s + up.z * k;
        const o = (i * (sides + 1) + j) * 3;
        n[o] = nx;
        n[o + 1] = ny;
        n[o + 2] = nz;
        p[o] = point.x + nx * r;
        p[o + 1] = point.y + ny * r;
        p[o + 2] = point.z + nz * r;
      }
    }
    this.end.copy(tangent);
    position.needsUpdate = true;
    normal.needsUpdate = true;
  }
}

/** Bends a soft mesh away from its pivot; the tip moves most. Used for the beard. */
export class Floppy {
  private base: Float32Array;
  private baseNormal: Float32Array;
  constructor(
    readonly mesh: Mesh,
    private pivotY: number,
    private length: number,
  ) {
    const { position, normal } = mesh.geometry.attributes;
    this.base = (position!.array as Float32Array).slice();
    this.baseNormal = (normal!.array as Float32Array).slice();
    mesh.geometry.setAttribute("rest", new BufferAttribute(this.base, 3));
    mesh.frustumCulled = false;
  }

  /** Radians at the tip: `sideways` swings in x, `forward` lifts towards the viewer. */
  update(sideways: number, forward: number, stretch = 1) {
    const { position, normal } = this.mesh.geometry.attributes;
    const p = position!.array as Float32Array;
    const n = normal!.array as Float32Array;
    const { base, baseNormal, pivotY, length } = this;
    for (let i = 0; i < p.length; i += 3) {
      const drop = pivotY - base[i + 1]!;
      const t = Math.min(1.2, Math.max(0, drop / length));
      const bend = t * t * (1.5 - 0.5 * t);
      const ax = forward * bend;
      const az = sideways * bend;
      const cx = Math.cos(ax);
      const sx = Math.sin(ax);
      const cz = Math.cos(az);
      const sz = Math.sin(az);
      const y0 = drop > 0 ? -drop * stretch : -drop;
      const y1 = y0 * cx + 0;
      const z1 = base[i + 2]! - y0 * sx;
      p[i] = base[i]! * cz - y1 * sz;
      p[i + 1] = pivotY + base[i]! * sz + y1 * cz;
      p[i + 2] = z1;
      const ny = baseNormal[i + 1]! * cx + baseNormal[i + 2]! * sx;
      const nz = baseNormal[i + 2]! * cx - baseNormal[i + 1]! * sx;
      n[i] = baseNormal[i]! * cz - ny * sz;
      n[i + 1] = baseNormal[i]! * sz + ny * cz;
      n[i + 2] = nz;
    }
    position!.needsUpdate = true;
    normal!.needsUpdate = true;
  }
}
