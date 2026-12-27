import {
  Euler,
  Group,
  Mesh,
  PlaneGeometry,
  PointLight,
  Quaternion,
  Vector3,
  type MeshBasicMaterial,
  type PerspectiveCamera,
} from "three";
import { SLOTS } from "../../../shared/contract";
import { OPEN_MS, UNWRAP_MOTION_MS } from "../../../shared/timing";
import { freeGeometry } from "../kit/build";
import type { Studio } from "../kit/materials";
import { clamp, mix, smooth } from "../kit/motion";
import type { Stage } from "../stage";
import type { Part } from "../world";
import { Capsules } from "./capsules";

export const OPEN = OPEN_MS / UNWRAP_MOTION_MS;
// Part the shells early enough to hold the sponsor face before the timed flip.
export const SPLIT = 0.18;
export const CREDIT = 0.29;
export const SHOW_RADIUS = 1.78;

const at = new Vector3();
const tilt = new Euler();
const turn = new Quaternion();
const pose = new Quaternion();
const launch = new Quaternion();

/** Both halves and the card share this pose at the instant the prize is announced. */
export function showPosition(position: Vector3) {
  position.x = -1.32 + position.x * 0.16;
  position.y += 2.7;
  return position;
}

export function showPose(stage: Stage, camera: PerspectiveCamera, position: Vector3, rotation: Quaternion) {
  showPosition(stage.spotlight(position));
  rotation.copy(camera.quaternion).multiply(pose.setFromEuler(tilt.set(-0.51, 0, -0.035)));
}

export class Presents implements Part {
  readonly root = new Group();
  private capsules: Capsules;
  private winner: Capsules;
  /** The partner printed on each shell, the jackpot's last. */
  private printed: number[] = [];
  private shade: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private halo: Mesh;
  private glow = new PointLight("#ffbf58", 0, 5, 1.5);

  constructor(studio: Studio, fine: boolean) {
    this.capsules = new Capsules(
      studio,
      Array.from({ length: SLOTS.length + 1 }, (_, i) => i),
      fine ? 40 : 28,
    );
    // Only the winning shell needs this many facets for its close-up.
    this.winner = new Capsules(studio, [0], fine ? 72 : 48);
    this.winner.set(0, at, turn, 0);
    const gradient = studio.paint(128, 128, (ctx) => {
      const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
      g.addColorStop(0, "#fff");
      g.addColorStop(0.36, "#ffffffec");
      g.addColorStop(1, "#ffffff00");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
    });
    this.shade = new Mesh(new PlaneGeometry(14, 12), studio.haze(gradient, "#040e25", 0));
    this.shade.renderOrder = 4;
    this.halo = new Mesh(new PlaneGeometry(4.6, 4.6), studio.light(studio.textures.radial, "#ffab45", 0.68));
    this.root.add(this.capsules, this.winner, this.shade, this.glow, this.halo);
  }

  update(stage: Stage, camera: PerspectiveCamera) {
    const { time, slots, jackpot, state, reveal } = stage;
    const hero = stage.phase === "unwrapping" ? (stage.risky ? slots.length : state.targetSlot) : null;
    this.winner.visible = false;
    this.shade.visible = false;
    for (let i = 0; i <= slots.length; i++) {
      const special = i === slots.length;
      const slot = slots[i];
      const ball = special ? jackpot : slot!;
      const partner = stage.partners[special ? stage.jackpotSlot : i]!;
      if (this.printed[i] !== partner) {
        this.capsules.setPartner(i, partner);
        this.printed[i] = partner;
      }
      const radius = special ? stage.jackpotRadius : stage.pile.seats[i]!.r;
      const amount = special ? clamp(jackpot.shown) : slot!.shown ? slot!.scale : 0;
      const resting = 1 - ball.held;
      const pitch = -0.46 - 0.12 * resting;
      const yaw = (-0.19 - ball.at.x * 0.043) * resting;
      const roll = Math.sin(i * 4.7) * 0.09 * resting;
      turn.copy(ball.turn).multiply(pose.setFromEuler(tilt.set(pitch, yaw, roll, "YXZ")));
      at.copy(ball.at);
      this.capsules.set(i, at, turn, i === hero ? 0 : radius * amount);
      if (i === hero) {
        // Keep the stage's tumble, then bring the capsule up to the lens. The two shells
        // keep moving after the game stops drawing the closed ball at OPEN.
        const rise = smooth(0.04, SPLIT, reveal);
        launch.copy(turn);
        showPose(stage, camera, at, turn);
        at.lerp(ball.at, 1 - rise);
        turn.slerp(launch, 1 - rise);
        const size = mix(radius, SHOW_RADIUS, rise);
        const open = Math.max(0, (reveal - SPLIT) / (CREDIT - SPLIT));
        this.winner.visible = open < 3;
        this.winner.setPartner(0, partner);
        this.winner.set(0, at, turn, size, open);
        this.winner.refresh();

        this.shade.material.opacity = rise * 0.83 * (1 - smooth(OPEN, OPEN + 0.32, reveal));
        this.shade.visible = this.shade.material.opacity > 0.01;
        this.shade.position.copy(at).lerp(camera.position, -0.14);
        this.shade.quaternion.copy(camera.quaternion);
      }
    }
    this.capsules.refresh();

    const power = hero === slots.length ? 0 : clamp(jackpot.shown) * (1 - jackpot.held);
    this.glow.intensity = power * (4 + 1.4 * Math.sin(time * 5) * jackpot.excite);
    this.glow.position.copy(jackpot.at).y += 0.7;
    this.halo.visible = power > 0.02;
    this.halo.scale.setScalar(power);
    this.halo.position.copy(jackpot.at).z -= 0.85;
    this.halo.quaternion.copy(camera.quaternion);
  }

  dispose() {
    this.glow.dispose();
    freeGeometry(this.root);
  }
}

export function rayTexture(studio: Studio) {
  return studio.paint(256, 256, (ctx) => {
    ctx.translate(128, 128);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const wide = i % 2 ? 0.075 : 0.13;
      const g = ctx.createRadialGradient(0, 0, 6, 0, 0, i % 2 ? 100 : 126);
      g.addColorStop(0, "rgba(255,255,255,0.85)");
      g.addColorStop(0.35, "rgba(255,255,255,0.4)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 127, a - wide, a + wide);
      ctx.fill();
    }
  });
}
