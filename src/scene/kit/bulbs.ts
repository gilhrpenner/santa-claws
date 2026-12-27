import { Color, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, SphereGeometry } from "three";
import type { Studio } from "./materials";

export type Bulb = { x: number; y: number; z: number; size?: number; color: string };

const matrix = new Matrix4();
const tint = new Color();

/** A string of lamps in one draw call, plus soft halos in another. */
export class Bulbs {
  readonly root = new Group();
  private lamps: InstancedMesh;
  private halos: InstancedMesh;
  private colors: Color[];

  constructor(studio: Studio, readonly bulbs: Bulb[], halo = 0.3) {
    this.colors = bulbs.map((b) => new Color(b.color));
    const material = studio.glowing("#ffffff", 1);
    this.lamps = new InstancedMesh(new SphereGeometry(1, 12, 10), material, bulbs.length);
    this.halos = new InstancedMesh(
      new PlaneGeometry(1, 1),
      studio.light(studio.textures.radial, "#ffffff", halo),
      bulbs.length,
    );
    this.halos.renderOrder = 5;
    for (const mesh of [this.lamps, this.halos]) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(bulbs.length * 3).fill(1), 3);
      mesh.frustumCulled = false;
      this.root.add(mesh);
    }
    this.place();
  }

  place() {
    this.bulbs.forEach((b, i) => {
      const s = b.size ?? 0.11;
      this.lamps.setMatrixAt(i, matrix.makeScale(s, s, s).setPosition(b.x, b.y, b.z));
      this.halos.setMatrixAt(i, matrix.makeScale(s * 9, s * 9, 1).setPosition(b.x, b.y, b.z + s));
    });
    this.lamps.instanceMatrix.needsUpdate = true;
    this.halos.instanceMatrix.needsUpdate = true;
  }

  /** `power(i)` runs from 0 (dark glass) to 1 (lit) and may overshoot. */
  light(power: (i: number) => number, over?: Color) {
    for (let i = 0; i < this.bulbs.length; i++) {
      const p = power(i);
      tint.copy(over ?? this.colors[i]!);
      this.halos.setColorAt(i, tint.multiplyScalar(p * p));
      tint.copy(over ?? this.colors[i]!);
      this.lamps.setColorAt(i, tint.multiplyScalar(0.22 + 2.1 * p));
    }
    this.lamps.instanceColor!.needsUpdate = true;
    this.halos.instanceColor!.needsUpdate = true;
  }
}
