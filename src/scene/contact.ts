import { Vector3 } from "three";
import type { SceneState } from "../../shared/contract";
import type { Pile } from "../../shared/heap";
import { supportsAt } from "../../shared/contact";
import { ease } from "./kit/motion";

/** Contact constraints for a body on a swivel. The winch lowers the centre until
 * a sphere supports one end. If both ends touch, the rope must go slack. */
export class Sling {
  pitch = 0;
  rise = 0;
  private pushes: Vector3[] = [];
  readonly offsets: Vector3[] = [];
  moving = false;

  constructor(private pile: Pile) {
    this.fill(pile);
  }

  fill(pile: Pile) {
    this.pile = pile;
    this.moving = false;
    for (const list of [this.pushes, this.offsets]) {
      list.length = 0;
      for (let i = 0; i < pile.spheres.length; i++) list.push(new Vector3());
    }
  }

  // A loaded capsule gives a little, rolls away from the contact and settles
  // back into its pocket. Do not displace the prize the server awarded.
  settle(touching: boolean, dt: number) {
    if (!touching && !this.moving) return;
    const amount = ease(0, 1, touching ? 23 : 9, dt);
    this.moving = false;
    for (const [i, offset] of this.offsets.entries()) {
      if (touching) offset.lerp(this.pushes[i]!, amount);
      else offset.multiplyScalar(1 - amount);
      if (offset.lengthSq() < 1e-8) offset.setScalar(0);
      else this.moving = true;
    }
  }

  solve(x: number, y: number, z: number, yaw: number, scale: number, state: SceneState) {
    for (const push of this.pushes) push.setScalar(0);
    const support = supportsAt(
      this.pile,
      x,
      y,
      z,
      yaw,
      scale,
      state.slots.map((s) => s.filled),
      state.targetSlot,
      this.pushes,
    );
    this.pitch = support.pitch;
    this.rise = support.rise;
  }
}
