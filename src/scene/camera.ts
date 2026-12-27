import { type PerspectiveCamera, Vector3 } from "three";
import { clamp, ease, mix, smooth } from "./kit/motion";
import { GROUND, INNER_X, type Layout, type Stage } from "./stage";

export const tallness = (aspect: number) => 1 - smooth(0.62, 1.15, aspect);

/** Height of the roof's snowy top above the rail. */
export const ROOF = 3.7;
const HALF_X = INNER_X + 0.75;
const FRONT = 4.95;

type Fit = { half: number; x: number; y: number };

/**
 * A product-photo camera: level, a little above the rail and round to the left, with a lens shift
 * that frames the machine while its posts stay upright. The shot is fitted to the corners that
 * must stay visible, so it holds in any window.
 */
export class Camera {
  private drift = new Vector3();
  private calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  private corner = new Vector3();

  private fit(camera: PerspectiveCamera, corners: readonly (readonly [number, number, number])[], aspect: number, pad: readonly [number, number, number]): Fit {
    let left = 9;
    let right = -9;
    let low = 9;
    let high = -9;
    for (const [x, y, z] of corners) {
      const p = this.corner.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
      left = Math.min(left, p.x / -p.z);
      right = Math.max(right, p.x / -p.z);
      low = Math.min(low, p.y / -p.z);
      high = Math.max(high, p.y / -p.z);
    }
    const [side, top, bottom] = pad;
    // Padding is a share of the finished picture, so solve for the size that leaves room for it.
    const byHeight = (high - low) / 2 / (1 - top - bottom);
    const byWidth = (right - left) / 2 / aspect / (1 - 2 * side);
    const half = Math.max(byHeight, byWidth);
    const spare = half * 2 - (high - low) - half * 2 * (top + bottom);
    // On a phone the machine sits a touch above the middle, where thumbs do not cover it.
    return { half, x: (left + right) / 2, y: low - half * 2 * bottom - spare * 0.56 + half };
  }

  update(camera: PerspectiveCamera, layout: Layout, stage: Stage, aspect: number) {
    const { tall, railY } = layout;
    const { santa, time, dt, focus, close, hold } = stage;
    if (!this.calm) {
      const { drift } = this;
      drift.x = ease(drift.x, clamp(santa.at.x / INNER_X, -1, 1) * 0.9 + Math.sin(time * 0.21) * 0.35, 1.5, dt);
      drift.y = ease(drift.y, Math.sin(time * 0.17) * 0.18 - clamp(stage.drop) * 0.35, 1.5, dt);
    }
    const jolt = this.calm ? 0 : stage.shake;
    const distance = mix(21, 27, tall);
    camera.position.set(
      mix(-5.3, -4.6, tall) + this.drift.x + Math.sin(time * 71) * 0.07 * jolt,
      railY + mix(2.4, 2.6, tall) + this.drift.y + Math.sin(time * 83) * 0.09 * jolt,
      distance,
    );
    camera.lookAt(0, camera.position.y, 0);
    camera.updateMatrixWorld();

    const top = railY + ROOF;
    const sides = [[-HALF_X, 0, FRONT], [HALF_X, 0, FRONT], [HALF_X, 0, -FRONT], [-HALF_X, 0, -FRONT]] as const;
    const whole = this.fit(camera, [...sides, [0, top, 3], [-3, GROUND, 8.4], [5, GROUND, 7.6]], aspect, [0.02, 0.045, 0.03]);
    const play = this.fit(camera, [...sides, [0, railY + 1.7, FRONT], [2, -0.9, 5]], aspect, [0.015, 0.02, 0.06]);
    const k = smooth(0, 1, focus);
    let half = mix(whole.half, play.half, k);
    let x = mix(whole.x, play.x, k);
    let y = mix(whole.y, play.y, k);
    // Leans in on the grab.
    const lean = this.calm ? 0 : smooth(0, 1, close) * mix(0.2, 0.26, tall);
    const target = this.corner.set(hold.x, hold.y + 1.6, hold.z).applyMatrix4(camera.matrixWorldInverse);
    x = mix(x, target.x / -target.z, lean);
    y = mix(y, target.y / -target.z, lean);
    half *= 1 - lean * 0.85;

    camera.near = 5;
    camera.far = 260;
    const near = camera.near;
    camera.fov = (2 * Math.atan(half) * 180) / Math.PI;
    camera.projectionMatrix.makePerspective(
      (x - half * aspect) * near, (x + half * aspect) * near,
      (y + half) * near, (y - half) * near,
      near, camera.far, camera.coordinateSystem,
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
}
