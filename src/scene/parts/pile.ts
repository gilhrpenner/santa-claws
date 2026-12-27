import { BufferAttribute, BufferGeometry, Euler, Group, Mesh, Quaternion, Vector3 } from "three";
import { SLOTS } from "../../../shared/contract";
import { BED_Y, MAX_FILLERS, type Pile as Filling } from "../../../shared/heap";
import { freeGeometry } from "../kit/build";
import type { Studio } from "../kit/materials";
import { clamp, seeded, smooth } from "../kit/motion";
import { GUARD, INNER_X, INNER_Z, type Stage } from "../stage";
import type { Part } from "../world";
import { Capsules } from "./capsules";

const at = new Vector3();
const turn = new Quaternion();

function pack({ heap }: Filling, partners: number[]) {
  const rand = seeded(1225 + Math.round(heap[0]!.x * 1024) + heap.length);
  // The front row faces the player squarely.
  const featured = 3;
  return heap.map(({ x, y, z, r }, i) => {
    const tilt = i < featured ? 0.11 : 0.72;
    return {
      partner: partners[SLOTS.length + i]!,
      at: new Vector3(x, y, z),
      turn: new Quaternion().setFromEuler(
        new Euler(-0.56 + (rand() - 0.5) * tilt, -0.22 - x * 0.043 + (rand() - 0.5) * tilt, (rand() - 0.5) * tilt * 1.7, "YXZ"),
      ),
      r,
    };
  });
}

/** Flat tray under the capsules, cut away around the chute. */
function lining({ spheres }: Filling) {
  const position: number[] = [];
  const index: number[] = [];
  const patch = (x0: number, x1: number, z0: number, z1: number) => {
    const nx = Math.ceil((x1 - x0) / 0.14);
    const nz = Math.ceil((z1 - z0) / 0.14);
    const start = position.length / 3;
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const x = x0 + ((x1 - x0) * i) / nx;
        const z = z0 + ((z1 - z0) * j) / nz;
        position.push(x, BED_Y, z);
      }
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const a = start + j * (nx + 1) + i;
        index.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
      }
  };
  const [ex, ez] = [INNER_X + 0.34, INNER_Z + 0.4];
  const [gx, gz] = [GUARD.x, GUARD.z];
  patch(-ex, ex, -ez, gz);
  patch(gx, ex, gz, ez);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  // Bake the soft contact under each sphere into the tray, including empty dimples
  // when a capsule has been taken. The low-quality view has no screen-space occlusion.
  const shade = new Float32Array(position.length);
  for (let i = 0; i < position.length; i += 3) {
    let light = 1;
    for (const { x, z, r } of spheres) {
      const dx = position[i]! - x;
      const dz = position[i + 2]! - z;
      const d = (dx * dx + dz * dz) / (r * r);
      if (d < 2.2) light *= 0.08 + 0.92 * smooth(0.08, 2.2, d);
    }
    shade.fill(light, i, i + 3);
  }
  geometry.setAttribute("color", new BufferAttribute(shade, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}


export class Pile implements Part {
  readonly root = new Group();
  private filling?: Filling;
  private bodies: ReturnType<typeof pack> = [];
  private balls: Capsules;
  private bed: Mesh;
  /** Baked contact shadows, which only show once the balls have come to rest. */
  private shade = new Float32Array();
  private shaded = 1;
  private displaced = false;
  private kick = { x: 0, z: 0, age: 9, power: 0 };

  constructor(studio: Studio, fine: boolean) {
    this.balls = new Capsules(studio, Array.from({ length: MAX_FILLERS }, () => 0), fine ? 32 : 20);
    this.bed = new Mesh(
      new BufferGeometry(),
      studio.make({
        color: "#b4c1d4",
        rough: 0.63,
        grain: 16,
        depth: 0.018,
        env: 0.34,
      }),
    );
    this.bed.receiveShadow = true;
    this.root.add(this.bed, this.balls);
  }

  private refill(filling: Filling, partners: number[]) {
    this.filling = filling;
    this.bodies = pack(filling, partners);
    this.bodies.forEach((b, i) => {
      this.balls.setPartner(i, b.partner);
      this.balls.set(i, b.at, b.turn, b.r);
    });
    this.balls.count = this.bodies.length;
    this.balls.refresh();
    this.bed.geometry.dispose();
    this.bed.geometry = lining(filling);
    this.shade = (this.bed.geometry.getAttribute("color").array as Float32Array).slice();
    this.shaded = 1;
  }

  private shadow(amount: number) {
    if (amount === this.shaded) return;
    this.shaded = amount;
    const colour = this.bed.geometry.getAttribute("color");
    for (let i = 0; i < this.shade.length; i++) colour.array[i] = 0.8 + (this.shade[i]! - 0.8) * amount;
    colour.needsUpdate = true;
  }

  update(stage: Stage) {
    const { kick } = this;
    if (this.filling !== stage.pile) this.refill(stage.pile, stage.partners);
    for (const burst of stage.bursts)
      if (burst.kind === "snow" && burst.at.y > 0)
        Object.assign(kick, { x: burst.at.x, z: burst.at.z, age: 0, power: burst.power });
    const { rain } = stage;
    this.shadow(rain ? smooth(0.7, 2.9, rain.time) : 1);
    if (rain) {
      this.displaced = true;
      this.bodies.forEach((b, i) => {
        const j = SLOTS.length + i;
        const { at: spot, state } = rain.drops[j]!;
        turn.copy(stage.rolls[j]!).multiply(b.turn);
        at.copy(spot);
        this.balls.set(i, at, turn, stage.curtain || state === "waiting" ? 0 : b.r);
      });
      this.balls.refresh();
      return;
    }
    if (kick.age > 0.65 && !stage.contact.moving && !this.displaced) return;
    this.displaced = stage.contact.moving;
    kick.age += stage.dt;
    this.bodies.forEach((b, i) => {
      const d = Math.hypot(b.at.x - kick.x, b.at.z - kick.z);
      const beat = clamp((kick.age - d * 0.05) / 0.42);
      const hop = d > 2.6 ? 0 : Math.sin(beat * Math.PI) * Math.exp(-d * 0.8) * 0.45 * kick.power;
      const offset = stage.contact.offsets[SLOTS.length + i]!;
      this.balls.set(i, at.copy(b.at).setY(b.at.y + hop).add(offset), b.turn, b.r);
    });
    this.balls.refresh();
  }

  dispose() {
    freeGeometry(this.root);
  }
}
