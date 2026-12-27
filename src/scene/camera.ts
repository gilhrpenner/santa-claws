import { type PerspectiveCamera, Vector3 } from "three";
import { clamp, ease, mix, smooth } from "./kit/motion";
import { GROUND, INNER_X, type Layout, type Stage } from "./stage";
import { view, type Area } from "./view";

/** 1 in a window so narrow that a taller machine fills it better, 0 in a wide one. */
export const tallness = (aspect: number) => 1 - smooth(0.43, 0.66, aspect);

/** Height of the roof's snowy top above the rail. */
export const ROOF = 3.7;
const HALF_X = INNER_X + 0.75;
const FRONT = 4.95;

/** Half the window's height and the middle of the shot, both on a plane one unit away. */
type Fit = { half: number; x: number; y: number };

/**
 * A product-photo camera: level, a little above the rail and round to the left, with a lens shift
 * that frames the machine while its posts stay upright. The shot is fitted to the corners that
 * must stay visible, inside the part of the window the page leaves free, so nothing that matters
 * is ever behind a panel.
 */
export class Camera {
  private zoom = 1;
  private yaw = 0;
  private elevation = 0;
  private drift = new Vector3();
  private calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  private corner = new Vector3();

  /** The free area, eased, so the machine glides when a panel opens. */
  private clear: Area | null = null;

  private fit(camera: PerspectiveCamera, corners: readonly (readonly [number, number, number])[], wide: number, high: number, pad: readonly [number, number, number]): Fit {
    let left = 9;
    let right = -9;
    let low = 9;
    let top = -9;
    for (const [x, y, z] of corners) {
      const p = this.corner.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
      left = Math.min(left, p.x / -p.z);
      right = Math.max(right, p.x / -p.z);
      low = Math.min(low, p.y / -p.z);
      top = Math.max(top, p.y / -p.z);
    }
    const [side, above, below] = pad;
    // Padding is a share of the free area, so solve for the size that leaves room for it.
    const byHeight = (top - low) / 2 / high / (1 - above - below);
    const byWidth = (right - left) / 2 / wide / (1 - 2 * side);
    const half = Math.max(byHeight, byWidth);
    return { half, x: (left + right) / 2, y: (low + top) / 2 + (above - below) * half * high };
  }

  /** Follows the page's free area, and jumps to it on the first frame. */
  private free(dt: number) {
    const { clear } = view;
    if (!this.clear || this.calm) this.clear = { ...clear };
    const now = this.clear;
    for (const edge of ["left", "right", "top", "bottom"] as const) now[edge] = ease(now[edge], clear[edge], 5, dt);
    return now;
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
      railY + mix(0.85, 1.05, tall) + this.drift.y + Math.sin(time * 83) * 0.09 * jolt,
      distance,
    );
    // Orbit the cabinet independently of Santa and restore the angle after a prize.
    const reveal = stage.phase === "unwrapping" || stage.phase === "deciding" ||
      (stage.phase === "dropping" && !view.steady);
    const yaw = reveal ? 0 : view.yaw;
    const elevation = reveal ? 0 : view.elevation;
    this.yaw = this.calm ? yaw : ease(this.yaw, yaw, 16, dt);
    this.elevation = this.calm ? elevation : ease(this.elevation, elevation, 16, dt);
    const pivot = railY * 0.5;
    const height = camera.position.y - pivot;
    const radius = Math.hypot(camera.position.x, distance);
    const angle = Math.atan2(camera.position.x, distance) + this.yaw;
    const horizontal = radius * Math.cos(this.elevation) - height * Math.sin(this.elevation);
    camera.position.set(
      Math.sin(angle) * horizontal,
      pivot + height * Math.cos(this.elevation) + radius * Math.sin(this.elevation),
      Math.cos(angle) * horizontal,
    );
    camera.lookAt(0, pivot + height / Math.cos(this.elevation), 0);
    camera.updateMatrixWorld();

    const area = this.free(dt);
    // The free area's size, in halves of the window's height.
    const high = area.bottom - area.top;
    const wide = (area.right - area.left) * aspect;
    const top = railY + ROOF;
    const sides = [[-HALF_X, 0, FRONT], [HALF_X, 0, FRONT], [HALF_X, 0, -FRONT], [-HALF_X, 0, -FRONT], [0, top, 3]] as const;
    const corners = sides.slice(0, 4);
    const whole = this.fit(camera, [
      ...sides, [-6.6, GROUND, 7.6], [6.6, GROUND, 7.6],
      ...corners.flatMap(([x, , z]) => [[x, GROUND, z], [x, top, z]] as const),
    ], wide, high, [0.02, 0.02, 0.03]);
    const play = this.fit(camera, [...sides, [2, -0.9, 5]], wide, high, [0.015, 0.015, 0.03]);
    const k = view.steady ? 1 : smooth(0, 1, focus);
    let half = mix(whole.half, play.half, k);
    let x = mix(whole.x, play.x, k);
    let y = mix(whole.y, play.y, k);
    // Leans in on the grab.
    const lean = this.calm ? 0 : smooth(0, 1, close) * mix(0.2, 0.26, tall) * (view.steady ? 0.35 : 1);
    const target = this.corner.set(hold.x, hold.y + 1.6, hold.z).applyMatrix4(camera.matrixWorldInverse);
    x = mix(x, target.x / -target.z, lean);
    y = mix(y, target.y / -target.z, lean);
    half *= 1 - lean * 0.85;
    // Zoom the lens around the working space. Ease back for the foreground
    // reveal so even the widest card fits, then restore the player's setting.
    const requested = reveal ? 1 : view.zoom;
    this.zoom = this.calm ? requested : ease(this.zoom, requested, 10, dt);
    const zoom = this.zoom / (1 + lean * (this.zoom - 1));
    const anchor = this.corner.set(
      santa.at.x * 0.83,
      mix(railY * 0.50, hold.y + 1.2, clamp(stage.drop) * 0.85),
      santa.at.z * 0.7,
    ).applyMatrix4(camera.matrixWorldInverse);
    const follow = 1 - 1 / zoom;
    x = mix(x, anchor.x / -anchor.z, follow);
    y = mix(y, anchor.y / -anchor.z, follow);
    half /= zoom;
    // Shifts the lens so the middle of the shot lands in the middle of the free area.
    x -= (area.left + area.right - 1) * half * aspect;
    y += (area.top + area.bottom - 1) * half;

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
