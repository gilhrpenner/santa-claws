import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { SLOTS } from "../../../shared/contract";
import { box, freeGeometry, Glue } from "../kit/build";
import type { Studio } from "../kit/materials";
import { clamp, seeded } from "../kit/motion";
import { ball, drum, ring, sculpt, stick, type Lump, type V3 } from "../kit/sculpt";
import { GUARD, INNER_X, INNER_Z, mound, type Stage } from "../stage";
import type { Part } from "../world";
import { starShape } from "./cabinet";

const WALL_X = INNER_X + 0.3;
const WALL_Z = INNER_Z + 0.36;
/** Room kept clear round each of the presents that can be won. */
const NEST = 0.56;

type Body = { x: number; y: number; z: number; r: number };

/** Drops toys on the heap and lets them push each other apart until they rest. Same every time. */
function settle(count: number): Body[] {
  const rand = seeded(1225);
  const bodies: Body[] = [];
  while (bodies.length < count) {
    const x = (rand() * 2 - 1) * WALL_X;
    const z = (rand() * 2 - 1) * WALL_Z;
    if (x < GUARD.x + 0.3 && z > GUARD.z - 0.3) continue;
    bodies.push({ x, z, y: mound(x, z) + 0.4 + rand() * 0.8, r: 0.27 + rand() ** 1.6 * 0.21 });
  }
  for (let step = 0; step < 70; step++) {
    const firm = step > 45 ? 0.5 : 0.36;
    for (const body of bodies) body.y -= step < 55 ? 0.05 : 0.015;
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]!;
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j]!;
        const dx = b.x - a.x;
        const reach = (a.r + b.r) * 0.92;
        if (dx > reach || dx < -reach) continue;
        const dz = b.z - a.z;
        if (dz > reach || dz < -reach) continue;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= reach * reach || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        const push = ((reach - d) / d) * firm;
        a.x -= dx * push; a.y -= dy * push; a.z -= dz * push;
        b.x += dx * push; b.y += dy * push; b.z += dz * push;
      }
      for (const { x, z } of SLOTS) {
        const dx = a.x - x;
        const dz = a.z - z;
        const d = Math.hypot(dx, dz) || 0.01;
        const reach = NEST + a.r * 0.86;
        if (d < reach) {
          a.x += (dx / d) * (reach - d);
          a.z += (dz / d) * (reach - d);
        }
      }
      a.x = clamp(a.x, a.r - WALL_X, WALL_X - a.r);
      a.z = clamp(a.z, a.r - WALL_Z, WALL_Z - a.r);
      const overX = GUARD.x + 0.06 + a.r - a.x;
      const overZ = a.z + a.r + 0.06 - GUARD.z;
      if (overX > 0 && overZ > 0) {
        if (overX < overZ) a.x += overX;
        else a.z -= overZ;
      }
      // Half buried in tissue, so nothing looks stood on.
      // Never higher than the shoulders of a present behind it.
      const blocks = SLOTS.some(({ x, z }) => Math.abs(a.x - x) < 0.75 && a.z > z && a.z < z + 1.25);
      a.y = clamp(a.y, mound(a.x, a.z) + a.r * 0.45, mound(a.x, a.z) + (blocks ? 0.26 : 0.95));
    }
  }
  return bodies;
}

const JEWELS = ["#a3142b", "#0f6b45", "#2347a8", "#6b2a9c", "#b8481f", "#a8296a"];
const SWEETS = ["#c4284a", "#2c6fc2", "#7a35b0", "#1d8a5a"];
const CREAM = "#f6e6cc";

type Kind = { geometry: BufferGeometry; colors: string[]; share: number; size: number };

/** Every toy fits a ball of radius one. White parts take the colour of each copy. */
function toyBox(fine: boolean): Kind[] {
  const cell = fine ? 0.13 : 0.2;
  const bounds = { min: [-1.2, -1.2, -1.2] as V3, max: [1.2, 1.2, 1.2] as V3 };
  const clay = (lumps: Lump[], detail = 1) => sculpt(lumps, { ...bounds, cell: cell * detail, crease: 0.4 });

  const bauble = new Glue()
    .add(new SphereGeometry(0.95, fine ? 24 : 16, fine ? 16 : 10), "#fff")
    .add(new CylinderGeometry(0.22, 0.26, 0.24, 12), "#d8a840", { p: [0, 1, 0] })
    .add(new TorusGeometry(0.13, 0.04, 6, 14), "#d8a840", { p: [0, 1.2, 0] })
    .geometry();
  const parcel = new Glue()
    .add(box(1.6, 1.25, 1.45, 0.1, 2), "#fff")
    .add(box(0.32, 1.32, 1.52, 0.05, 1), CREAM)
    .add(box(1.67, 1.32, 0.32, 0.05, 1), CREAM)
    .add(new SphereGeometry(0.2, 10, 8), CREAM, { p: [0, 0.74, 0] })
    .add(new SphereGeometry(0.3, 10, 8), CREAM, { p: [-0.3, 0.78, 0], s: [1.1, 0.6, 0.7], r: [0, 0, 0.5] })
    .add(new SphereGeometry(0.3, 10, 8), CREAM, { p: [0.3, 0.78, 0], s: [1.1, 0.6, 0.7], r: [0, 0, -0.5] })
    .geometry();
  const sweet = new Glue()
    .add(new SphereGeometry(0.62, fine ? 20 : 14, 12), "#fff", { s: [1.05, 0.9, 0.9] })
    .add(new TorusGeometry(0.5, 0.09, 6, 20), CREAM, { p: [0.12, 0, 0], r: [0, Math.PI / 2 - 0.3, 0] })
    .add(new TorusGeometry(0.44, 0.08, 6, 20), CREAM, { p: [-0.3, 0, 0], r: [0, Math.PI / 2 - 0.3, 0] })
    .add(new CylinderGeometry(0.5, 0.1, 0.5, 9, 1), "#fff", { p: [0.88, 0, 0], r: [0, 0, -Math.PI / 2] })
    .add(new CylinderGeometry(0.5, 0.1, 0.5, 9, 1), "#fff", { p: [-0.88, 0, 0], r: [0, 0, Math.PI / 2] })
    .geometry();
  const cane = new Glue();
  for (let i = 0; i < 9; i++) cane.add(new CylinderGeometry(0.2, 0.2, 0.2, 12), i % 2 ? CREAM : "#c41c2e", { p: [-0.3, -1 + i * 0.19, 0] });
  for (let i = 0; i < 7; i++) {
    const a = Math.PI - (i / 6) * Math.PI * 1.05;
    cane.add(new CylinderGeometry(0.2, 0.2, 0.24, 12), i % 2 ? "#c41c2e" : CREAM, { p: [0.08 + Math.cos(a) * 0.38, 0.66 + Math.sin(a) * 0.38, 0], r: [0, 0, a] });
  }
  const capsule = new Glue()
    .add(new SphereGeometry(0.92, fine ? 24 : 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), CREAM)
    .add(new SphereGeometry(0.92, fine ? 24 : 16, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), "#fff")
    .add(new TorusGeometry(0.92, 0.06, 6, 30), "#fff", { r: [Math.PI / 2, 0, 0] })
    .geometry();
  const cube = new Glue().add(box(1.35, 1.35, 1.35, 0.16, 2), "#e9cfa4");
  for (const [axis, turn] of [[0, 0], [0, 1], [0, 2], [0, 3], [1, 1], [1, 3]] as const) {
    const r: [number, number, number] = axis ? [(turn * Math.PI) / 2, 0, 0] : [0, (turn * Math.PI) / 2, 0];
    const n = axis ? [0, turn === 1 ? -0.68 : 0.68, 0] : [Math.sin((turn * Math.PI) / 2) * 0.68, 0, Math.cos((turn * Math.PI) / 2) * 0.68];
    cube.add(box(1.05, 1.05, 0.05, 0.02, 1), "#fff", { p: n as [number, number, number], r });
    cube.add(starShape(0.36, 0.05), CREAM, { p: n.map((v) => v * 1.05) as [number, number, number], r });
  }

  const eye = (x: number, y: number, z: number): Lump => ({ d: ball([x, y, z], 0.09), color: "#120d10", melt: 0.005 });
  const teddy = clay([
    { d: ball([0, -0.42, 0], [0.6, 0.58, 0.5]), color: "#fff" },
    { d: ball([0, 0.42, 0.06], [0.58, 0.5, 0.48]), color: "#fff", melt: 0.08 },
    { d: ball([-0.46, 0.84, 0], 0.21), color: "#fff", melt: 0.05 },
    { d: ball([0.46, 0.84, 0], 0.21), color: "#fff", melt: 0.05 },
    { d: ball([0, 0.28, 0.5], [0.26, 0.2, 0.16]), color: CREAM, melt: 0.03 },
    { d: ball([0, 0.36, 0.67], 0.08), color: "#120d10", melt: 0.005 },
    eye(-0.2, 0.54, 0.5), eye(0.2, 0.54, 0.5),
    { d: stick([-0.5, -0.2, 0.1], [-0.78, -0.48, 0.42], 0.2), color: "#fff", melt: 0.06 },
    { d: stick([0.5, -0.2, 0.1], [0.78, -0.48, 0.42], 0.2), color: "#fff", melt: 0.06 },
    { d: stick([-0.34, -0.8, 0.1], [-0.46, -0.88, 0.6], 0.23), color: "#fff", melt: 0.06 },
    { d: stick([0.34, -0.8, 0.1], [0.46, -0.88, 0.6], 0.23), color: "#fff", melt: 0.06 },
  ], 0.8);
  const cookie = clay([
    { d: ball([0, 0.55, 0], [0.4, 0.4, 0.17]), color: "#a5571f" },
    { d: stick([0, 0.2, 0], [0, -0.3, 0], 0.32), color: "#a5571f", melt: 0.05 },
    { d: stick([-0.75, 0.1, 0], [0.75, 0.1, 0], 0.19), color: "#a5571f", melt: 0.08 },
    { d: stick([-0.1, -0.3, 0], [-0.42, -0.92, 0], 0.22), color: "#a5571f", melt: 0.08 },
    { d: stick([0.1, -0.3, 0], [0.42, -0.92, 0], 0.22), color: "#a5571f", melt: 0.08 },
    { d: stick([-0.2, 0.42, 0.18], [0.2, 0.42, 0.18], 0.05), color: CREAM },
    { d: ball([-0.15, 0.65, 0.17], 0.07), color: CREAM }, { d: ball([0.15, 0.65, 0.17], 0.07), color: CREAM },
    { d: ball([0, 0.0, 0.3], 0.08), color: "#d4263b" }, { d: ball([0, -0.28, 0.3], 0.08), color: "#1f9a5f" },
  ], 0.8);
  const stocking = clay([
    { d: stick([-0.15, 0.7, 0], [-0.1, -0.3, 0], 0.36, 0.38), color: "#fff" },
    { d: stick([-0.1, -0.45, 0], [0.55, -0.62, 0.05], 0.4, 0.33), color: "#fff", melt: 0.12 },
    { d: drum([-0.16, 0.78, 0], 0.46, 0.2, 0.1), color: CREAM, melt: 0.02 },
    { d: ball([0.72, -0.64, 0.05], 0.3), color: CREAM, melt: 0.02 },
  ]);
  const lolly = new Glue()
    .add(new CylinderGeometry(0.06, 0.06, 1.3, 8), CREAM, { p: [0, -0.55, 0] })
    .add(new CylinderGeometry(0.62, 0.62, 0.24, 28), "#fff", { p: [0, 0.5, 0], r: [Math.PI / 2, 0, 0] })
    .add(new TorusGeometry(0.4, 0.07, 8, 26), CREAM, { p: [0, 0.5, 0.11] })
    .add(new TorusGeometry(0.17, 0.06, 8, 20), CREAM, { p: [0, 0.5, 0.11] })
    .geometry();
  const bell = clay([
    { d: drum([0, 0.05, 0], 0.62, 0.62, 0.26, 0.3), color: "#fff" },
    { d: ring([0, -0.56, 0], 0.62, 0.13), color: "#fff", melt: 0.1 },
    { d: ball([0, -0.72, 0], 0.2), color: CREAM, melt: 0.02 },
    { d: ball([-0.24, 0.78, 0.1], [0.3, 0.16, 0.16], 0.4), color: "#c41c2e", melt: 0.02 },
    { d: ball([0.24, 0.78, 0.1], [0.3, 0.16, 0.16], -0.4), color: "#c41c2e", melt: 0.02 },
  ]);

  return [
    { geometry: bauble, colors: JEWELS, share: 5, size: 0.9 },
    { geometry: parcel, colors: JEWELS, share: 4, size: 1.05 },
    { geometry: sweet, colors: SWEETS, share: 3, size: 1.1 },
    { geometry: capsule, colors: [...SWEETS, "#d06a1e"], share: 2, size: 0.95 },
    { geometry: cube.geometry(), colors: ["#b5203a", "#2356a8", "#1d7a50"], share: 2, size: 0.95 },
    { geometry: teddy, colors: ["#7d4a2a", "#c78a8f", "#5a3522"], share: 3, size: 1.25 },
    { geometry: cookie, colors: ["#fff"], share: 2, size: 1.3 },
    { geometry: stocking, colors: ["#b5162a", "#14704c"], share: 2, size: 1.25 },
    { geometry: lolly, colors: ["#c22d6c", "#2c6fc2", "#6f2fa5"], share: 2, size: 1.3 },
    { geometry: cane.geometry(), colors: ["#fff"], share: 3, size: 1.3 },
    { geometry: bell, colors: ["#c77f2a"], share: 1, size: 1.05 },
  ];
}

/** The tissue the toys lie on, left open where the chute is. */
function tissue() {
  const position: number[] = [];
  const index: number[] = [];
  const patch = (x0: number, x1: number, z0: number, z1: number) => {
    const nx = Math.ceil((x1 - x0) / 0.32);
    const nz = Math.ceil((z1 - z0) / 0.32);
    const start = position.length / 3;
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const x = x0 + ((x1 - x0) * i) / nx;
        const z = z0 + ((z1 - z0) * j) / nz;
        position.push(x, mound(x, z), z);
      }
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const a = start + j * (nx + 1) + i;
        index.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
      }
  };
  const skirt = (points: [number, number][]) => {
    const start = position.length / 3;
    for (const [x, z] of points) position.push(x, mound(x, z), z, x, -0.02, z);
    for (let i = 0; i < points.length - 1; i++) {
      const a = start + i * 2;
      index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  };
  const [ex, ez] = [INNER_X + 0.34, INNER_Z + 0.4];
  const [gx, gz] = [GUARD.x + 0.05, GUARD.z - 0.05];
  patch(-ex, ex, -ez, gz);
  patch(gx, ex, gz, ez);
  const along: [number, number][] = [];
  for (let i = 0; i <= 14; i++) along.push([-ex + ((gx + ex) * i) / 14, gz]);
  for (let i = 1; i <= 12; i++) along.push([gx, gz + ((ez - gz) * i) / 12]);
  skirt(along);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const matrix = new Matrix4();
const at = new Vector3();
const scale = new Vector3();
const tint = new Color();

/** Everything in the machine that cannot be won: loose toys and sweets, up to the glass. */
export class Pile implements Part {
  readonly root = new Group();
  private toys: { mesh: InstancedMesh; index: number; at: Vector3; turn: Quaternion; size: number }[] = [];
  private kick = { x: 0, z: 0, age: 9, power: 0 };

  constructor(studio: Studio, fine: boolean) {
    const kinds = toyBox(fine);
    const bodies = settle(fine ? 460 : 320);
    const rand = seeded(77);
    const bag = kinds.flatMap((kind, k) => Array.from({ length: kind.share }, () => k));
    const gloss = studio.make({ rough: 0.42, coat: 0.7, polish: 0.16, depth: 0, env: 0.8, aimed: true });
    const picks = bodies.map(() => bag[Math.floor(rand() * bag.length)]!);
    kinds.forEach((kind, k) => {
      const mine = bodies.filter((_, i) => picks[i] === k);
      const mesh = new InstancedMesh(kind.geometry, gloss, mine.length);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mine.forEach((body, index) => {
        const turn = new Quaternion().setFromAxisAngle(at.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(), rand() * 6.3);
        const size = body.r * kind.size;
        const place = new Vector3(body.x, body.y, body.z);
        // Deeper in the heap is darker, which is most of what makes it look like a heap.
        const depth = clamp((body.y - mound(body.x, body.z) - 0.05) / 0.6);
        const color = kind.colors[Math.floor(rand() * kind.colors.length)]!;
        mesh.setColorAt(index, tint.set(color).multiplyScalar(0.34 + 0.66 * depth));
        mesh.setMatrixAt(index, matrix.compose(place, turn, scale.setScalar(size)));
        this.toys.push({ mesh, index, at: place, turn, size });
      });
      this.root.add(mesh);
    });
    const paper = new Mesh(tissue(), studio.make({ color: "#8a1024", rough: 0.85, painted: false, grain: 2.6, depth: 0.2, env: 0.5, aimed: true }));
    paper.receiveShadow = true;
    this.root.add(paper);
  }

  update(stage: Stage) {
    const { kick } = this;
    for (const burst of stage.bursts)
      if (burst.kind === "snow" && burst.at.y > 0) Object.assign(kick, { x: burst.at.x, z: burst.at.z, age: 0, power: burst.power });
    if (kick.age > 0.8) return;
    kick.age += stage.dt;
    // A landing makes the neighbours hop.
    const life = clamp(1 - kick.age / 0.75);
    for (const toy of this.toys) {
      const d = Math.hypot(toy.at.x - kick.x, toy.at.z - kick.z);
      if (d > 2.6) continue;
      const beat = clamp((kick.age - d * 0.06) / 0.42);
      const hop = Math.sin(beat * Math.PI) * Math.exp(-d * 0.8) * 0.62 * kick.power * (life > 0 ? 1 : 0);
      toy.mesh.setMatrixAt(toy.index, matrix.compose(at.copy(toy.at).setY(toy.at.y + hop), toy.turn, scale.setScalar(toy.size)));
      toy.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    freeGeometry(this.root);
  }
}
