import {
  Bone, CylinderGeometry, Euler, Group, Mesh, MeshStandardMaterial, Quaternion,
  SkinnedMesh, Vector3,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Studio } from "../kit/materials";
import { smooth } from "../kit/motion";
import { openModel } from "../model";
import { WAY, type Stage } from "../stage";
import type { Part } from "../world";

const orientation = new Quaternion();
const rotation = new Quaternion();
const angles = new Euler();
const inverse = new Quaternion();
const toward = new Vector3();
const aim = new Vector3();
const axis = new Vector3();

/** Blender bone axes vary across the rig. Keep the rest transform and pose each
 * joint relative to the model, independent of which side Santa is on. */
export class GrinchRig {
  private joints = new Map<string, { bone: Bone; rest: Quaternion; basis: Quaternion }>();
  constructor(private scene: Group) {
    scene.updateMatrixWorld(true);
    scene.traverse((bone) => {
      if (bone instanceof Bone)
        this.joints.set(bone.name, {
          bone, rest: bone.quaternion.clone(), basis: bone.getWorldQuaternion(new Quaternion()),
        });
    });
  }

  private bend(name: string, x: number, y: number, z: number) {
    const { bone, rest, basis } = this.joints.get(name)!;
    rotation.setFromEuler(angles.set(x, y, z));
    bone.quaternion.copy(rest).multiply(inverse.copy(basis).invert()).multiply(rotation).multiply(basis);
  }

  private point(name: string, child: string, direction: Vector3) {
    const { bone, rest } = this.joints.get(name)!;
    bone.quaternion.copy(rest);
    const next = this.joints.get(child)!.bone;
    bone.parent!.getWorldQuaternion(inverse).invert();
    axis.copy(next.position).normalize().applyQuaternion(bone.quaternion);
    direction.normalize().applyQuaternion(inverse);
    bone.quaternion.premultiply(rotation.setFromUnitVectors(axis, direction));
  }

  pose(time: number, side: number, wind: number, hit: number, target: Vector3) {
    const sway = Math.sin(time * 4);
    const lean = hit * 0.34 - wind * 0.19;
    this.bend("Spine", 0.08, -side * wind * 0.32, -side * lean);
    this.bend("Head", 0.05 + 0.1 * wind, side * (0.12 + wind * 0.16), side * (0.15 * wind + lean * 0.5));
    this.bend("Jaw", 0.13 * hit, 0, 0);
    this.bend("Crest", -0.12 * sway - hit * 0.24, 0, 0);
    for (const suffix of ["", "L", "R"]) {
      this.bend("Cape1" + suffix, 0.16 + hit * 0.35 + 0.08 * sway, 0, 0);
      this.bend("Cape2" + suffix, 0.12 * Math.sin(time * 5 - 0.7), 0, side * lean);
    }
    this.bend("Tail1", 0, 0.3 * sway, 0);
    const facing = this.scene.getWorldQuaternion(orientation);
    for (const s of [-1, 1]) {
      const end = s === 1 ? "L" : "R";
      this.bend("Brow" + end, 0, 0, s * 0.18 * wind);
      this.bend("Thigh" + end, -0.45 + s * (0.17 * sway + side * lean), 0, s * 0.12);
      this.bend("Shin" + end, 0.66 + 0.2 * wind, 0, 0);
      const lead = s === side;
      const upper = "UpperArm" + end, fore = "Forearm" + end, hand = "Hand" + end;
      const stretch = lead ? hit : 0;
      // Wind the elbow back, then extend the arm towards Santa's actual position.
      aim.set(s * 0.56, -0.74, lead ? 0.25 - wind : -0.35).applyQuaternion(facing);
      this.point(upper, fore, aim.lerp(toward.copy(target).add(axis.set(0, -0.18, 0)), stretch));
      aim.set(s * 0.18, lead ? 0.42 + wind * 0.5 : -0.45, 0.85).applyQuaternion(facing);
      this.point(fore, hand, aim.lerp(target, stretch));
      aim.set(s * 0.18, lead ? 0.3 : -0.65, 0.85).applyQuaternion(facing);
      this.point(hand, "Middle1" + end, aim.lerp(target, stretch));
      for (const finger of ["Index", "Middle", "Ring", "Pinky"])
        this.bend(finger + "1" + end, -(lead ? 0.58 * (1 - hit) : 0.25), 0, 0);
    }
  }
}

function release(scene: Group) {
  const skeletons = new Set<SkinnedMesh["skeleton"]>();
  scene.traverse((part) => {
    if (!(part instanceof SkinnedMesh)) return;
    part.geometry.dispose();
    part.material.dispose();
    skeletons.add(part.skeleton);
  });
  for (const skeleton of skeletons) skeleton.dispose();
}

const target = new Vector3();
export class Grinch implements Part {
  readonly root = new Group();
  private body = new Group();
  private cable = new Mesh(new CylinderGeometry(0.026, 0.026, 1, 8), new MeshStandardMaterial({ color: "#825832" }));
  private rig?: GrinchRig;
  private started = false;
  private disposed = false;

  constructor(private studio: Studio) {
    this.root.name = "Grinch";
    this.root.visible = false;
    this.root.add(this.body, this.cable);
  }

  private async load() {
    this.started = true;
    const { scene } = await new GLTFLoader().parseAsync(await openModel("Grinch").bytes, "");
    if (this.disposed) return release(scene);
    scene.traverse((part) => {
      if (!(part instanceof SkinnedMesh)) return;
      part.frustumCulled = false;
      part.castShadow = true;
      part.material.envMap = this.studio.clay.envMap;
      part.material.envMapIntensity = 0.7;
    });
    this.rig = new GrinchRig(scene);
    scene.position.y = -0.9;
    this.body.add(scene);
  }

  update({ state, elf, time, santa, layout, phase }: Stage) {
    if (state.elf.visible && !this.started) void this.load().catch(() => {
      // Keep the machine playable if the optional character download fails.
      console.warn("Could not load Grinch model");
    });
    this.root.visible = !!this.rig && state.elf.visible && phase !== "attract" && elf.shown > 0.02;
    if (!this.root.visible) return;
    const side = WAY[elf.dir][0] || Math.sign(santa.at.x - elf.at.x) || 1;
    const t = 1 - elf.shove;
    const hit = smooth(0, 0.16, t) * (1 - smooth(0.36, 0.88, t));
    const wind = elf.windup * (1 - hit);
    const size = layout.size * 1.91;
    target.copy(santa.at).sub(elf.at).normalize();
    this.root.position.copy(elf.at).addScaledVector(target, 0.42 * hit);
    this.root.position.y += (1 - elf.shown) * (layout.railY + 2 - elf.at.y) + Math.sin(time * 3) * 0.07;
    this.body.rotation.set(0, side * (0.55 + 0.36 * hit), Math.sin(time * 2) * 0.05);
    this.body.scale.setScalar(size);
    this.cable.scale.y = Math.max(0.01, layout.railY + 0.65 - this.root.position.y);
    this.cable.position.set(0, this.cable.scale.y / 2, -0.36);
    this.rig!.pose(time, side, wind, hit, target);
  }

  dispose() {
    this.disposed = true;
    release(this.body);
    this.cable.geometry.dispose();
    this.cable.material.dispose();
  }
}
