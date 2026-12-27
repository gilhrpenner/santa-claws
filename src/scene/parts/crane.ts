import { CatmullRomCurve3, CylinderGeometry, Group, Mesh, Quaternion, SphereGeometry, TorusGeometry, TubeGeometry, Vector3 } from "three";
import { box, freeGeometry, Glue, solid } from "../kit/build";
import { Hose } from "../kit/hose";
import type { Studio } from "../kit/materials";
import { mix } from "../kit/motion";
import { ball, ring, sculpt } from "../kit/sculpt";
import { INNER_X, INNER_Z, YOKE, type Layout, type Stage } from "../stage";
import type { Part } from "../world";
import { starShape } from "./cabinet";

const from = new Vector3();
const to = new Vector3();
const UP = new Vector3(0, 1, 0);
const DOWN = new Vector3(0, -1, 0);
const LILAC = "#6a35a8";

/** The working gantry, the arch Santa hangs in, and the mitten that lives in the heap. */
export class Crane implements Part {
  readonly root = new Group();
  private rails = new Group();
  private bridge = new Group();
  private trolley = new Group();
  private rollers: Mesh[] = [];
  private wheels: Mesh[] = [];
  private cable: Mesh;
  private yoke = new Group();
  private thief = new Group();
  private sleeve: Hose;
  private grip: Mesh;

  constructor(studio: Studio, fine: boolean) {
    const { lacquer, clay } = studio;
    const metal = studio.make({ rough: 0.26, metal: 0.85, depth: 0, env: 1.1 });
    const steel = "#dfe4ee";

    // Two fixed rails run front to back; the bridge rides on them.
    const rails = new Glue();
    for (const x of [-1, 1]) {
      rails.add(box(0.3, 0.16, INNER_Z * 2, 0.04), steel, { p: [x * (INNER_X - 0.12), 0.34, 0] });
      rails.add(new CylinderGeometry(0.08, 0.08, INNER_Z * 2, 14), "#fff", { p: [x * (INNER_X - 0.12), 0.46, 0], r: [Math.PI / 2, 0, 0] });
    }
    this.rails.add(rails.mesh(metal, "none"));

    const beams = new Glue();
    for (const z of [-0.36, 0.36]) beams.add(new CylinderGeometry(0.1, 0.1, INNER_X * 2 - 0.4, 14), "#fff", { p: [0, 0.2, z], r: [0, 0, Math.PI / 2] });
    for (const x of [-1, 1]) beams.add(box(0.5, 0.42, 1.24, 0.12), "#c2182a", { p: [x * (INNER_X - 0.2), 0.2, 0] });
    this.bridge.add(beams.mesh(metal, "cast"));
    const wheel = new Glue()
      .add(new CylinderGeometry(0.2, 0.2, 0.14, 20), "#2b2438", { r: [Math.PI / 2, 0, 0] })
      .add(new CylinderGeometry(0.09, 0.09, 0.18, 14), "#ffc24a", { r: [Math.PI / 2, 0, 0] })
      .add(box(0.29, 0.06, 0.17, 0.02), "#ffc24a")
      .add(box(0.06, 0.29, 0.17, 0.02), "#ffc24a")
      .geometry();
    for (const x of [-1, 1])
      for (const z of [-0.36, 0.36]) {
        const roller = solid(wheel, lacquer, "none");
        roller.position.set(x * (INNER_X - 0.5), 0.42, z);
        roller.rotation.y = Math.PI / 2;
        this.rollers.push(roller);
        this.bridge.add(roller);
      }

    const cart = new Glue()
      .add(box(1.5, 0.5, 1.16, 0.17), "#c2182a", { p: [0, 0, 0] })
      .add(box(1.1, 0.16, 1.22, 0.06), "#fff0d2", { p: [0, 0, 0] })
      .add(new CylinderGeometry(0.34, 0.28, 0.24, 24), "#fff0d2", { p: [0, -0.32, 0] })
      .add(new CylinderGeometry(0.2, 0.2, 0.1, 20), "#2b2438", { p: [0, -0.44, 0] });
    this.trolley.add(cart.mesh(lacquer));
    for (const x of [-0.5, 0.5]) {
      const mesh = solid(wheel, lacquer, "none");
      mesh.position.set(x, 0.3, 0.6);
      this.wheels.push(mesh);
      this.trolley.add(mesh);
    }
    const lamp = new Mesh(new SphereGeometry(0.1, 12, 10), studio.glowing("#ff5a3c", 2.2));
    lamp.position.set(0, 0, 0.66);
    this.trolley.add(lamp);

    this.cable = solid(new CylinderGeometry(0.065, 0.065, 1, 10), studio.make({
      color: "#fff", rough: 0.4, metal: 0.5, painted: false, depth: 0,
      pattern: "diffuseColor.rgb = mix(vec3(0.14, 0.13, 0.17), vec3(0.75, 0.72, 0.7), band(vRest.y * 9.0 + atan(vRest.x, vRest.z) / 6.2831853, 0.5));",
    }), "cast");

    this.yoke.add(...this.arch(studio, metal));
    this.root.add(this.rails, this.bridge, this.trolley, this.cable, this.yoke);

    const mitten = sculpt(
      [
        { d: ball([0, -0.42, 0], [0.5, 0.46, 0.42]), color: LILAC },
        { d: ball([-0.42, -0.86, 0.12], [0.2, 0.36, 0.2], 0.25), color: LILAC, melt: 0.16 },
        { d: ball([0.42, -0.86, 0.16], [0.2, 0.36, 0.2], -0.25), color: LILAC, melt: 0.16 },
        { d: ball([0, -0.88, 0.38], [0.22, 0.36, 0.18]), color: LILAC, melt: 0.16 },
        { d: ring([0, 0.0, 0], 0.32, 0.15), color: "#fff0d2", melt: 0.04 },
      ],
      { min: [-0.85, -1.35, -0.65], max: [0.85, 0.3, 0.75], cell: fine ? 0.06 : 0.085 },
    );
    this.sleeve = new Hose(studio.make({
      color: "#fff", rough: 0.85, grain: 12, depth: 0.02, rest: true,
      pattern: "diffuseColor.rgb = mix(vec3(0.17, 0.05, 0.36), vec3(0.95, 0.62, 0.12), band(vRest.y * 9.0, 0.6));",
    }), () => 0.27, 20, 16);
    this.grip = solid(mitten, clay);
    this.thief.add(this.grip, this.sleeve.mesh);
    this.thief.visible = false;
    this.root.add(this.thief);
  }

  /** A bucket handle, bolted to his belt, with a hub on top where a claw would normally go. */
  private arch(studio: Studio, metal: ReturnType<Studio["make"]>) {
    const path: Vector3[] = [];
    for (const [x, y] of [[1.52, -0.06], [1.62, 0.9], [1.6, 1.9], [1.32, 2.72], [0.72, 3.14], [0, 3.24]] as const) path.push(new Vector3(x, y, 0));
    const whole = [...path, ...path.slice(0, -1).reverse().map((p) => new Vector3(-p.x, p.y, 0))];
    const bail = new Mesh(new TubeGeometry(new CatmullRomCurve3(whole), 72, 0.085, 12), studio.make({
      rough: 0.35, coat: 0.8, painted: false, depth: 0,
      pattern: "diffuseColor.rgb = mix(vec3(0.62, 0.012, 0.03), vec3(1.0, 0.93, 0.82), band((vRest.y - abs(vRest.x) * 0.9) * 1.7, 0.5));",
    }));
    bail.castShadow = true;
    const hub = new Glue()
      .add(new CylinderGeometry(0.36, 0.46, 0.2, 28), "#e4e8f0", { p: [0, 3.2, 0] })
      .add(new CylinderGeometry(0.28, 0.36, 0.14, 28), "#c2182a", { p: [0, 3.36, 0] })
      .add(new TorusGeometry(0.13, 0.05, 10, 22), "#fff", { p: [0, YOKE + 0.05, 0] });
    const bolts = new Glue();
    for (const x of [-1, 1]) {
      bolts.add(new CylinderGeometry(0.25, 0.25, 0.2, 24), "#fff", { p: [x * 1.5, 0, 0], r: [0, 0, Math.PI / 2] });
      bolts.add(starShape(0.17, 0.08), "#fff", { p: [x * 1.6, 0, 0], r: [0, (x * Math.PI) / 2, 0] });
    }
    return [bail, hub.mesh(metal, "cast"), bolts.mesh(studio.gold, "cast")];
  }

  arrange({ railY }: Layout) {
    this.rails.position.y = railY;
    this.bridge.position.y = railY;
    this.trolley.position.y = railY;
  }

  update(stage: Stage) {
    const { santa, thief, layout, state } = stage;
    this.bridge.position.z = state.trolleyZ;
    this.trolley.position.x = state.trolleyX;
    this.trolley.position.z = state.trolleyZ;
    for (const roller of this.rollers) roller.rotation.z = -state.trolleyZ / 0.2;
    for (const wheel of this.wheels) wheel.rotation.z = -state.trolleyX / 0.2;

    const { size } = layout;
    this.yoke.position.copy(santa.at);
    this.yoke.quaternion.copy(santa.yoke);
    this.yoke.scale.setScalar(size);
    from.set(state.trolleyX, layout.railY - 0.4, state.trolleyZ);
    to.set(0, YOKE * size, 0).applyQuaternion(santa.lean).add(santa.at);
    this.cable.position.copy(from).add(to).multiplyScalar(0.5);
    to.sub(from);
    this.cable.scale.set(1, Math.max(0.01, to.length()), 1);
    this.cable.quaternion.setFromUnitVectors(UP, to.normalize());

    this.thief.visible = thief.shown;
    if (!thief.shown) return;
    const { sleeve, grip } = this;
    const { base, hand, wave, grab } = thief;
    const high = Math.max(0.5, hand.y - base.y);
    sleeve.a.copy(base).setY(base.y - 0.6);
    sleeve.d.copy(hand);
    if (wave > 0) {
      sleeve.b.copy(base).setY(base.y + high * 0.4);
      sleeve.c.set(mix(base.x, hand.x, 0.3), hand.y - 0.8, hand.z);
    } else {
      // Up, over the top, and down on the loot from above.
      sleeve.b.set(base.x + thief.side * 0.6, base.y + high * 1.1 + 0.6, base.z);
      sleeve.c.set(hand.x + thief.side * 0.35, hand.y + 1.5, hand.z + 0.1);
    }
    sleeve.update();
    grip.position.copy(hand);
    grip.quaternion.copy(new Quaternion().setFromUnitVectors(DOWN, sleeve.end));
    grip.scale.set(1.15 - 0.2 * grab, 1.1, 1.15 - 0.2 * grab);
  }

  dispose() {
    freeGeometry(this.root);
  }
}
