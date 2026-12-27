import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
  type PerspectiveCamera,
} from "three";
import { freeGeometry } from "../kit/build";
import type { Studio } from "../kit/materials";
import { clamp } from "../kit/motion";
import { GROUND, HIP, INNER_Z, pileHeight, type Burst, type Stage } from "../stage";
import type { Part } from "../world";
import { WRAP } from "./presents";
import { coal } from "./santa";

type Bit = {
  p: Vector3;
  v: Vector3;
  spin: Vector3;
  turn: Vector3;
  size: Vector3;
  life: number;
  age: number;
  gravity: number;
  drag: number;
  grow: number;
  alpha: number;
  /** Height it comes to rest at. */
  floor: number;
};

const matrix = new Matrix4();
const quaternion = new Quaternion();
const euler = new Euler();
const scale = new Vector3();
const color = new Color();
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/** A fixed pool of little things in one draw call. Old ones are reused, so nothing grows. */
class Pool {
  readonly mesh: InstancedMesh;
  private bits: Bit[];
  private next = 0;
  private fade: InstancedBufferAttribute | null = null;
  private busy = 0;

  constructor(geometry: PlaneGeometry | BoxGeometry | ReturnType<typeof coal>, material: Material, private count: number, private facing: boolean) {
    this.mesh = new InstancedMesh(geometry, material, count);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
    this.mesh.frustumCulled = false;
    this.bits = Array.from({ length: count }, (_, i) => {
      this.mesh.setMatrixAt(i, HIDDEN);
      return {
        p: new Vector3(), v: new Vector3(), spin: new Vector3(), turn: new Vector3(), size: new Vector3(1, 1, 1),
        life: 0, age: 1, gravity: 0, drag: 0, grow: 0, alpha: 1, floor: -99,
      };
    });
    if (facing) {
      this.fade = new InstancedBufferAttribute(new Float32Array(count), 1);
      geometry.setAttribute("fade", this.fade);
    }
  }

  add(tint: Color, set: (bit: Bit) => void) {
    const i = this.next;
    this.next = (i + 1) % this.count;
    const bit = this.bits[i]!;
    bit.age = 0;
    bit.life = 1;
    bit.gravity = 0;
    bit.drag = 0;
    bit.grow = 0;
    bit.alpha = 1;
    bit.floor = -99;
    bit.spin.set(0, 0, 0);
    bit.turn.set(0, 0, 0);
    set(bit);
    this.mesh.setColorAt(i, tint);
    this.mesh.instanceColor!.needsUpdate = true;
    this.busy = Math.max(this.busy, bit.life);
  }

  step(dt: number, camera: PerspectiveCamera) {
    this.mesh.visible = this.busy > 0;
    if (this.busy <= 0) return;
    this.busy -= dt;
    this.bits.forEach((bit, i) => {
      bit.age += dt;
      const t = bit.age / bit.life;
      if (t >= 1 || bit.life === 0) {
        this.mesh.setMatrixAt(i, HIDDEN);
        this.fade?.setX(i, 0);
        return;
      }
      const hold = Math.exp(-bit.drag * dt);
      bit.v.multiplyScalar(hold);
      bit.v.y -= bit.gravity * dt;
      bit.p.addScaledVector(bit.v, dt);
      bit.turn.addScaledVector(bit.spin, dt);
      if (bit.p.y < bit.floor) {
        bit.p.y = bit.floor;
        bit.v.set(bit.v.x * 0.5, Math.abs(bit.v.y) > 1.2 ? -bit.v.y * 0.3 : 0, bit.v.z * 0.5);
        bit.spin.multiplyScalar(0.4);
      }
      const size = 1 + bit.grow * t;
      const out = this.facing ? 1 : clamp((1 - t) * 5);
      if (this.facing) quaternion.copy(camera.quaternion).multiply(TURN.setFromAxisAngle(AXIS, bit.turn.z));
      else quaternion.setFromEuler(euler.set(bit.turn.x, bit.turn.y, bit.turn.z));
      matrix.compose(bit.p, quaternion, scale.copy(bit.size).multiplyScalar(size * out));
      this.mesh.setMatrixAt(i, matrix);
      this.fade?.setX(i, bit.alpha * (1 - t) * clamp(t * 12));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.fade) this.fade.needsUpdate = true;
  }
}

const AXIS = new Vector3(0, 0, 1);
const TURN = new Quaternion();
const spread = (amount: number) => (Math.random() - 0.5) * 2 * amount;

/** Confetti, torn wrapping, snow puffs, soot and falling coal. */
export class Effects implements Part {
  readonly root = new Group();
  private chips: Pool;
  private puffs: Pool;
  private lumps: Pool;
  private stars: Pool;
  private breathIn = 0;

  constructor(studio: Studio, fine: boolean) {
    this.chips = new Pool(new BoxGeometry(1, 1, 0.12), studio.make({ rough: 0.55, painted: false, depth: 0 }), fine ? 260 : 130, false);
    this.chips.mesh.castShadow = fine;
    this.lumps = new Pool(coal(0.36), studio.make({ rough: 0.4, depth: 0 }), 26, false);
    this.lumps.mesh.castShadow = true;
    const fading = (additive: boolean) => {
      const material = additive
        ? studio.light(studio.textures.star, "#ffffff")
        : studio.own(new MeshBasicMaterial({ map: studio.textures.puff, transparent: true, depthWrite: false }));
      material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float fade;\nvarying float vFade;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFade = fade;");
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying float vFade;")
          .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= vFade;");
      };
      material.customProgramCacheKey = () => "fading";
      return material;
    };
    this.puffs = new Pool(new PlaneGeometry(1, 1), fading(false), fine ? 110 : 60, true);
    this.puffs.mesh.renderOrder = 7;
    this.stars = new Pool(new PlaneGeometry(1, 1), fading(true), 60, true);
    this.stars.mesh.renderOrder = 8;
    this.root.add(this.chips.mesh, this.lumps.mesh, this.puffs.mesh, this.stars.mesh);
  }

  private fire(burst: Burst) {
    const { power, at: { x, y, z } } = burst;
    // Outside the glass things land in the snow, inside on the heap.
    const rest = z > INNER_Z ? GROUND + 0.12 : pileHeight(x, z) - 0.05;
    const puff = (tint: string, n: number, size: number, up: number, wide: number, life: number, alpha = 0.8) => {
      for (let i = 0; i < n; i++)
        this.puffs.add(color.set(tint), (b) => {
          b.p.set(x + spread(wide * 0.35), y + spread(0.15), z + spread(wide * 0.3));
          b.v.set(spread(wide * 2.4), up * (0.4 + Math.random()), spread(wide));
          b.size.setScalar(size * (0.6 + Math.random() * 0.7));
          b.drag = 3;
          b.grow = 1.1;
          b.life = life * (0.7 + Math.random() * 0.6);
          b.alpha = alpha;
          b.turn.z = Math.random() * 6;
          b.spin.z = spread(1);
        });
    };
    const shine = (tint: string, n: number, speed: number, size: number) => {
      for (let i = 0; i < n; i++)
        this.stars.add(color.set(tint).multiplyScalar(1.6), (b) => {
          const a = Math.random() * Math.PI * 2;
          b.p.set(x, y, z + 0.2);
          b.v.set(Math.cos(a) * speed * (0.4 + Math.random()), Math.sin(a) * speed * (0.4 + Math.random()), spread(1));
          b.size.setScalar(size * (0.5 + Math.random()));
          b.drag = 2.6;
          b.life = 0.7 + Math.random() * 0.7;
          b.spin.z = spread(5);
          b.turn.z = Math.random() * 6;
        });
    };
    const shred = (tints: readonly string[], n: number, speed: number, size: number) => {
      for (let i = 0; i < n; i++)
        this.chips.add(color.set(tints[i % tints.length]!), (b) => {
          const a = Math.random() * Math.PI * 2;
          const s = speed * (0.35 + Math.random() * 0.75);
          b.p.set(x + spread(0.4), y + spread(0.3), z + spread(0.2));
          b.v.set(Math.cos(a) * s, Math.abs(Math.sin(a)) * s + speed * 0.5, 1 + spread(1.1));
          b.size.set(size * (0.5 + Math.random()), size * (0.5 + Math.random()), size * 0.5);
          b.gravity = 9;
          b.drag = 1.5;
          b.life = 2 + Math.random() * 1.2;
          b.floor = rest;
          b.spin.set(spread(9), spread(9), spread(9));
        });
    };

    if (burst.kind === "snow") puff("#fff3e0", Math.round(12 * power), 0.7, 1.4, 0.9 * power, 0.8, 0.7);
    if (burst.kind === "steam") puff("#ffffff", Math.round(6 + 6 * power), 0.55, 1.6, 0.7, 0.8, 0.65);
    if (burst.kind === "sparkle") shine("#fff0b8", Math.round(12 * power), 3, 0.8);
    if (burst.kind === "soot") {
      puff("#2a2530", 22, 1.25, 1.8, 1.2, 1.7, 0.95);
      puff("#6b5f66", 8, 0.9, 2.6, 1, 1.5, 0.6);
    }
    if (burst.kind === "confetti") {
      shred(["#ff4d4d", "#ffd23f", "#3bd1c7", "#ffffff", "#ff8fd0", "#6fdc6f"], 90, 7.5, 0.2);
      shine("#ffe08a", 22, 5.5, 0.9);
    }
    if (burst.kind === "paper") {
      const wrap = WRAP[burst.tier];
      shred([wrap.paper, wrap.paper, wrap.ribbon], 46, 5.2, 0.42);
      puff("#fff3e0", 8, 1, 1, 0.9, 0.7);
    }
    if (burst.kind === "pow") {
      shine("#ffd45a", 12, 4.5, 0.85);
      puff("#ffffff", 5, 0.7, 0.8, 0.7, 0.5);
    }
    if (burst.kind === "coal")
      for (let i = 0; i < 16; i++)
        this.lumps.add(color.set("#fff"), (b) => {
          b.p.set(x + spread(1.1), y + Math.random() * 2.2, z + 0.5 + spread(0.7));
          b.v.set(spread(1.2), -2, 0.4 + spread(0.5));
          b.size.setScalar(0.6 + Math.random() * 0.6);
          b.gravity = 17;
          b.life = 4.2;
          b.floor = rest;
          b.spin.set(spread(6), spread(6), spread(6));
        });
  }

  update(stage: Stage, camera: PerspectiveCamera) {
    for (const burst of stage.bursts) this.fire(burst);
    // Ears whistle once he is close to bursting.
    this.breathIn -= stage.dt;
    if (stage.charge > 0.55 && this.breathIn < 0) {
      this.breathIn = 0.075;
      const { santa, layout } = stage;
      for (const side of [-1, 1])
        this.puffs.add(color.set("#ffffff"), (b) => {
          b.p.set(side * 1.05, HIP + 1.5, 0.3).multiplyScalar(layout.size).applyQuaternion(santa.body).add(santa.at);
          b.v.set(side * (3 + Math.random() * 1.5), 1.6 + Math.random(), 0.2);
          b.size.setScalar(0.34 + 0.3 * stage.charge);
          b.drag = 3.2;
          b.grow = 1.5;
          b.life = 0.55;
          b.alpha = 0.85;
          b.turn.z = Math.random() * 6;
        });
    }
    for (const pool of [this.chips, this.puffs, this.lumps, this.stars]) pool.step(stage.dt, camera);
  }

  dispose() {
    freeGeometry(this.root);
  }
}
