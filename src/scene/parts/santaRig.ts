import { BufferAttribute, DynamicDrawUsage, Mesh, Quaternion, Vector3, type Group } from "three";
import { smooth } from "../kit/motion";
import { type Arm, Posture } from "../posture";
import type { Stage } from "../stage";

const point = new Vector3();
const normal = new Vector3();
const other = new Vector3();
const along = new Vector3();
const tip = new Vector3(0.264, 0.07, -0.008);
const kneePivot = new Vector3(0, 0.445, 0);
const hatWeights = [-1, -1, -1, -1, -1, 0.01, 0.065, 0.19, 0.37, 0.6, 0.85, 1];
const bootCuff = 2;

/** The GLB is static, with the two sleeves joined into the coat mesh, the gloves into the
 * trim, and the pom into the beard. Bind just these vertices to joints, preserving the
 * authored seams, UVs, contact shading and normals, without splitting up the draw calls. */
class Skin {
  private positions: BufferAttribute;
  private normals: BufferAttribute;
  private rest: BufferAttribute;
  private restNormals: BufferAttribute;
  private readonly vertices: { i: number; side: number; weight: number }[] = [];

  constructor(mesh: Mesh, weight: (p: Vector3, i: number) => number) {
    const geo = mesh.geometry;
    const rawPos = geo.getAttribute("position");
    const rawNorm = geo.getAttribute("normal");
    const count = rawPos.count;
    // Unpack quantized or interleaved GLB attributes into Float32 buffers with the node transform baked in.
    const pos = new Float32Array(count * 3);
    const norm = new Float32Array(count * 3);
    const sx = mesh.scale.x, sy = mesh.scale.y, sz = mesh.scale.z;
    const tx = mesh.position.x, ty = mesh.position.y, tz = mesh.position.z;
    for (let i = 0; i < count; ++i) {
      point.fromBufferAttribute(rawPos, i);
      pos[i * 3] = point.x * sx + tx;
      pos[i * 3 + 1] = point.y * sy + ty;
      pos[i * 3 + 2] = point.z * sz + tz;
      normal.fromBufferAttribute(rawNorm, i).normalize();
      norm[i * 3] = normal.x;
      norm[i * 3 + 1] = normal.y;
      norm[i * 3 + 2] = normal.z;
    }
    this.positions = new BufferAttribute(pos, 3);
    this.normals = new BufferAttribute(norm, 3);
    this.positions.setUsage(DynamicDrawUsage);
    this.normals.setUsage(DynamicDrawUsage);
    geo.setAttribute("position", this.positions);
    geo.setAttribute("normal", this.normals);
    mesh.position.setScalar(0);
    mesh.scale.setScalar(1);
    mesh.frustumCulled = false;
    this.rest = this.positions.clone();
    this.restNormals = this.normals.clone();
    for (let i = 0; i < this.rest.count; ++i) {
      point.fromBufferAttribute(this.rest, i);
      const w = weight(point, i);
      if (w >= 0) this.vertices.push({ i, side: Number(point.x > 0), weight: w });
    }
  }

  pose(apply: (p: Vector3, n: Vector3, side: number, weight: number) => void) {
    for (const { i, side, weight } of this.vertices) {
      point.fromBufferAttribute(this.rest, i);
      normal.fromBufferAttribute(this.restNormals, i);
      apply(point, normal, side, weight);
      this.positions.setXYZ(i, point.x, point.y, point.z);
      this.normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    this.positions.needsUpdate = this.normals.needsUpdate = true;
  }
}

/** A sleeve segment rotates about a joint and stretches only along its axis. */
class Segment {
  private axis: Vector3;
  private length: number;
  private extra = new Vector3();
  readonly rotation = new Quaternion();

  constructor(private start: Vector3, end: Vector3, private anchor: Vector3) {
    this.axis = end.clone().sub(start);
    this.length = this.axis.length();
    this.axis.divideScalar(this.length);
  }

  aim(end: Vector3) {
    along.subVectors(end, this.anchor);
    const stretch = along.length() / this.length - 1;
    this.rotation.setFromUnitVectors(this.axis, along.normalize());
    this.extra.copy(along).multiplyScalar(stretch);
  }

  move(p: Vector3) {
    p.sub(this.start);
    const distance = p.dot(this.axis);
    return p.applyQuaternion(this.rotation).addScaledVector(this.extra, distance).add(this.anchor);
  }
}

class Sleeve {
  upper;
  lower;
  constructor(readonly arm: Arm) {
    this.upper = new Segment(arm.shoulder, arm.elbow, arm.shoulder);
    this.lower = new Segment(arm.elbow, arm.wrist, arm.bend);
  }

  update() {
    this.upper.aim(this.arm.bend);
    this.lower.aim(this.arm.cuff);
  }

  pose(p: Vector3, n: Vector3, w: number) {
    this.lower.move(other.copy(p));
    this.upper.move(p).lerp(other, w);
    other.copy(n).applyQuaternion(this.lower.rotation);
    n.applyQuaternion(this.upper.rotation).lerp(other, w).normalize();
  }
}

export class SantaRig {
  private head;
  private posture = new Posture();
  private sleeves = this.posture.arms.map((arm) => new Sleeve(arm));
  private coat: Skin;
  private trim: Skin;
  private legs: Skin[];
  private pom: Skin;
  private hat: Skin;
  private eyes: { mesh: Mesh; y: number }[];

  constructor(scene: Group) {
    this.head = scene.getObjectByName("Head")!;
    const meshes = new Map<string, Mesh>();
    scene.traverse((object) => {
      if (object instanceof Mesh) meshes.set(object.userData.name, object);
    });
    this.eyes = ["Ivory", "Chestnut", "Espresso", "Catchlight"].map((name) => {
      const mesh = meshes.get(name)!;
      return { mesh, y: mesh.position.y };
    });
    // The coat body occupies the first 1160 vertices of Holly red wool. The remainder
    // are two disconnected sleeves. Paint a short soft transition across each elbow.
    this.coat = new Skin(meshes.get("Holly red wool")!, (p, i) =>
      i < 1160 ? -1 : smooth(-0.074, 0.074, (Math.abs(p.x) - 0.371) * 0.62 - (p.y - 1.024) * 0.78),
    );
    this.trim = new Skin(meshes.get("Winter fleece")!, (p) =>
      p.y < 0.29 ? bootCuff : Math.abs(p.x) > 0.38 ? smooth(0.75, 0.634, p.y) : -1,
    );
    this.legs = [
      new Skin(meshes.get("Scarlet twill")!, (p) => p.y >= 0.54 ? -1 : smooth(0.54, 0.36, p.y)),
      new Skin(meshes.get("Black boots")!, () => 1),
      new Skin(meshes.get("Charcoal rubber")!, () => 1),
    ];
    this.pom = new Skin(meshes.get("Snow white")!, (p) => p.x > 0.2 ? 1 : -1);
    // Preserve the felt's taper as the tip bobs. Each ring has twelve
    // points, duplicated along the UV and normal seams.
    const sections = new Map<string, number>();
    this.hat = new Skin(meshes.get("Cranberry felt")!, (p) => {
      const key = p.toArray().join();
      if (!sections.has(key)) sections.set(key, Math.floor(sections.size / 12));
      return hatWeights[sections.get(key)!];
    });
  }

  update(stage: Stage) {
    const { posture, head } = this;
    posture.update(stage);
    head.position.copy(posture.neck);
    head.quaternion.copy(posture.look);
    // The four eye layers have different origins. Keep the catchlights on the pupils.
    const blink = smooth(0.105, 0.017, Math.abs((stage.time % 3.85) - 2.42));
    for (const { mesh, y } of this.eyes) {
      mesh.scale.y = 1 - blink * 0.97;
      mesh.position.y = y + (0.132 - y) * blink;
    }
    for (const sleeve of this.sleeves) sleeve.update();
    this.coat.pose((p, n, side, w) => this.sleeves[side].pose(p, n, w));
    const leg = (p: Vector3, n: Vector3, side: number, w: number) => {
      const q = posture.knees[side];
      other.copy(p).sub(kneePivot).applyQuaternion(q).add(kneePivot);
      p.lerp(other, w);
      n.lerp(other.copy(n).applyQuaternion(q), w).normalize();
    };
    for (const part of this.legs) part.pose(leg);
    this.trim.pose((p, n, side, w) => {
      if (w === bootCuff) return leg(p, n, side, 1);
      const { palm, rotation, hand, curl } = posture.arms[side];
      p.sub(palm).applyQuaternion(rotation);
      n.applyQuaternion(rotation);
      p.lerp(other.copy(p).applyQuaternion(curl), w).add(hand);
      n.lerp(other.copy(n).applyQuaternion(curl), w).normalize();
    });
    along.subVectors(posture.pom, tip);
    this.pom.pose((p) => p.add(along));
    this.hat.pose((p, _n, _side, w) => p.addScaledVector(along, w));
  }
}
