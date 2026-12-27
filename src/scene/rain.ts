import {
  Body,
  Box,
  Plane,
  SAPBroadphase,
  Sphere as Ball,
  Vec3,
  World,
  type ContactEquation,
} from "cannon-es";
import { clamp, seeded, smooth } from "../../shared/geometry";
import { GUARD, BED_Y, standard, WALL_X, WALL_Z, type Pile, type Sphere } from "../../shared/heap";

export type Hit = {
  index: number;
  x: number;
  y: number;
  z: number;
  power: number;
  on: "ball" | "velvet" | "santa";
};
type Vec = { x: number; y: number; z: number };
export type Drop = {
  home: Sphere;
  body: Body;
  /** Drawn centre, eased through the last few centimetres of settling. */
  at: Vec3;
  v: Vec3;
  spin: Vec3;
  start: number;
  state: "waiting" | "falling" | "home";
  calm: number;
  landed: number;
};

const STEP = 1 / 120;

/** Cannon handles gravity, rolling, impacts and restitution. Horizontal guides
 * keep the same prize under the claw in the live scene and in a shared replay. */
export class Rain {
  time = 0;
  done = false;
  readonly drops: Drop[];
  readonly hits: Hit[] = [];
  private spare = 0;
  private world = new World({ gravity: new Vec3(0, -31, 0) });
  private santa = new Body({
    type: Body.KINEMATIC,
    position: new Vec3(0, 100, 0),
  });

  constructor({ spheres }: Pile, top: number, seed = 1) {
    const world = this.world;
    world.broadphase = new SAPBroadphase(world);
    world.defaultContactMaterial.friction = 0.32;
    world.defaultContactMaterial.restitution = 0.22;
    world.defaultContactMaterial.contactEquationRelaxation = 2;
    const bed = new Body({ shape: new Plane(), position: new Vec3(0, BED_Y, 0) });
    bed.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(bed);
    const cabinet = new Body();
    for (const sign of [-1, 1]) {
      cabinet.addShape(new Box(new Vec3(0.5, 10, 6)), new Vec3(sign * (WALL_X + 0.5), 9, 0));
      cabinet.addShape(new Box(new Vec3(7, 10, 0.5)), new Vec3(0, 9, sign * (WALL_Z + 0.5)));
    }
    cabinet.addShape(
      new Box(new Vec3(3, GUARD.height / 2, 2)),
      new Vec3(GUARD.x - 3, GUARD.height / 2, GUARD.z + 2),
    );
    world.addBody(cabinet);
    this.santa.addShape(new Ball(0.85), new Vec3(0, 0.95, 0));
    this.santa.addShape(new Ball(1.15), new Vec3(0, -0.75, 0));
    world.addBody(this.santa);

    const random = seeded(seed);
    this.drops = spheres.map((home, index) => {
      const { x, z, r } = home;
      const body = new Body({
        mass: r ** 2,
        shape: new Ball(r),
        position: new Vec3(x, top + random() * 0.5, z),
        velocity: new Vec3(random() - 0.5, -3 - random(), random() - 0.5),
        angularVelocity: new Vec3(random() * 6 - 3, random() * 4 - 2, random() * 6 - 3),
        angularDamping: 0.8,
        linearDamping: 0.42,
      });
      const drop: Drop = {
        home,
        body,
        at: body.position.clone(),
        v: body.velocity,
        spin: body.angularVelocity,
        start: 0,
        landed: -1,
        state: "waiting",
        calm: 0,
      };
      body.addEventListener(
        "collide",
        ({ body: other, contact }: { body: Body; contact: ContactEquation }) => {
          if (drop.state !== "falling" || drop.landed >= 0 || other === cabinet) return;
          const { x, y, z } = body.position;
          const power = clamp(contact.getImpactVelocityAlongNormal() / 22);
          if (other === this.santa) {
            // Santa reacts to a bump, but these never go to the speakers.
            if (power > 0.14) this.hits.push({ index, x, y, z, power, on: "santa" });
            return;
          }
          // A glancing contact on the way down isn't a landing. Start settling
          // on the first support, even if that support is still bouncing.
          if (other !== bed && (other.position.y >= y - 0.25 || y > home.y + 0.35)) return;
          drop.landed = this.time;
          // Only the first descending impact on a stationary surface is audible.
          if (other.type === Body.STATIC && drop.v.y < -2 && power > 0.14)
            this.hits.push({ index, x, y, z, power, on: other === bed ? "velvet" : "ball" });
        },
      );
      return drop;
    });
    // Unseeded replays predate the refill animation.
    if (spheres === standard.spheres) {
      this.finish();
      return;
    }
    const order = [...this.drops].sort((a, b) => a.home.y - b.home.y);
    order.forEach((drop, i) => {
      const { x, z, r } = drop.home;
      drop.start = 0.05 + (1.8 * i) / order.length + random() * 0.055;
      for (const low of order.slice(0, i)) {
        if ((x - low.home.x) ** 2 + (z - low.home.z) ** 2 < (r + low.home.r) ** 2)
          drop.start = Math.max(drop.start, low.start + 0.68);
      }
    });
  }

  step(dt: number, santa?: Vec) {
    this.hits.length = 0;
    this.spare = Math.min(0.1, this.spare + dt);
    if (santa) {
      this.santa.position.set(santa.x, santa.y, santa.z);
      this.santa.aabbNeedsUpdate = true;
    }
    while (this.spare >= STEP && !this.done) {
      this.spare -= STEP;
      this.tick(santa);
    }
  }

  private settle(drop: Drop) {
    drop.state = "home";
    drop.calm = 1;
    drop.at.set(drop.home.x, drop.home.y, drop.home.z);
    drop.body.position.copy(drop.at);
    drop.v.setZero();
    drop.spin.setZero();
    drop.body.type = Body.STATIC;
    drop.body.mass = 0;
    drop.body.updateMassProperties();
    drop.body.aabbNeedsUpdate = true;
  }

  finish() {
    for (const drop of this.drops) if (drop.state !== "home") this.settle(drop);
    this.done = true;
  }

  private tick(santa?: Vec) {
    this.time += STEP;
    let pending = false;
    for (const drop of this.drops) {
      if (drop.state === "home") continue;
      pending = true;
      if (drop.state === "waiting") {
        if (this.time < drop.start) continue;
        drop.state = "falling";
        this.world.addBody(drop.body);
      }
      const { home, v, body } = drop;
      const at = body.position;
      // Feed the centre columns around Santa's shoulders.
      let { x, z } = home;
      if (santa && at.y > santa.y - 1.75) {
        const dx = home.x - santa.x,
          dz = home.z - santa.z;
        const distance = Math.hypot(dx, dz);
        const reach = home.r + 1.38;
        if (distance < reach) {
          x = santa.x + (distance ? dx / distance : 1) * reach;
          z = santa.z + (distance ? dz / distance : 0) * reach;
        }
      }
      // Limit penetration at the first impact.
      if (at.y < 4) v.y = Math.max(v.y, (-0.36 * home.r) / STEP);
      const age = drop.landed < 0 ? 0 : this.time - drop.landed;
      drop.calm = smooth(0.1, 0.52, age);
      const k = 13 + 23 * (1 - smooth(4.5, 7, at.y)) + drop.calm * 6;
      body.force.x = body.mass * k * ((x - at.x) * k - 2 * v.x);
      body.force.z = body.mass * k * ((z - at.z) * k - 2 * v.z);
      if (
        drop.calm === 1 &&
        Math.abs(at.y - home.y) < 0.12 &&
        Math.hypot(at.x - home.x, at.z - home.z) < 0.1 &&
        Math.abs(v.y) < 0.6
      )
        this.settle(drop);
    }
    this.world.step(STEP);
    // Ease out the last bit of motion before freezing the physical body.
    for (const { state, body, at, home, calm } of this.drops) {
      if (state !== "falling") continue;
      at.copy(body.position);
      if (calm > 0.6) {
        const ease = smooth(0.6, 1, calm);
        at.x += (home.x - at.x) * ease;
        at.y += (home.y - at.y) * ease;
        at.z += (home.z - at.z) * ease;
      }
    }
    if (!pending || this.time > 5) this.finish();
  }
}
