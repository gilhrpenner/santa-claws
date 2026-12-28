import { CylinderGeometry, Group, Mesh, Quaternion, SphereGeometry, TorusGeometry, Vector3 } from "three";
import { box, freeGeometry, Glue, solid } from "../kit/build";
import { Hose } from "../kit/hose";
import type { Studio } from "../kit/materials";
import { mix } from "../kit/motion";
import { ball, ring, sculpt } from "../kit/sculpt";
import { INNER_X, INNER_Z, MODEL, type Layout, type Stage } from "../stage";
import type { Part } from "../world";

const from = new Vector3();
const to = new Vector3();
const UP = new Vector3(0, 1, 0);
const DOWN = new Vector3(0, -1, 0);
const LILAC = "#6a35a8";

/** The working gantry, the swivel on Santa’s harness, and the mitten that lives in the heap. */
export class Crane implements Part {
  readonly root = new Group();
  private rails = new Group();
  private bridge = new Group();
  private trolley = new Group();
  private rollers: Mesh[] = [];
  private wheels: Mesh[] = [];
  private cable: Mesh;
  private swivel = new Group();
  private thief = new Group();
  private sleeve: Hose;
  private grip?: Mesh;
  private studio: Studio;
  private fine: boolean;

  constructor(studio: Studio, fine: boolean) {
    this.studio = studio;
    this.fine = fine;
    const { lacquer } = studio;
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

    // Brass ferrule and hinged eye seated on the model’s existing back plate.
    const ferrule = new Glue()
      .add(new TorusGeometry(0.115, 0.036, 10, 24), "#fff")
      .add(new CylinderGeometry(0.104, 0.127, 0.23, 18), "#fff", { p: [0, 0.19, 0] })
      .add(new CylinderGeometry(0.125, 0.125, 0.04, 18), "#fff", { p: [0, 0.29, 0] });
    this.swivel.add(ferrule.mesh(studio.gold, "cast"));
    this.root.add(this.rails, this.bridge, this.trolley, this.cable, this.swivel);

    this.sleeve = new Hose(studio.make({
      color: "#fff", rough: 0.85, grain: 12, depth: 0.02, rest: true,
      pattern: "diffuseColor.rgb = mix(vec3(0.17, 0.05, 0.36), vec3(0.95, 0.62, 0.12), band(vRest.y * 9.0, 0.6));",
    }), () => 0.27, 20, 16);
    this.thief.add(this.sleeve.mesh);
    this.thief.visible = false;
    this.root.add(this.thief);
  }

  /** Built on first snatch so startup never pays for a hidden prop. */
  private ensureGrip() {
    if (this.grip) return this.grip;
    const mitten = sculpt(
      [
        { d: ball([0, -0.42, 0], [0.5, 0.46, 0.42]), color: LILAC },
        { d: ball([-0.42, -0.86, 0.12], [0.2, 0.36, 0.2], 0.25), color: LILAC, melt: 0.16 },
        { d: ball([0.42, -0.86, 0.16], [0.2, 0.36, 0.2], -0.25), color: LILAC, melt: 0.16 },
        { d: ball([0, -0.88, 0.38], [0.22, 0.36, 0.18]), color: LILAC, melt: 0.16 },
        { d: ring([0, 0.0, 0], 0.32, 0.15), color: "#fff0d2", melt: 0.04 },
      ],
      { min: [-0.85, -1.35, -0.65], max: [0.85, 0.3, 0.75], cell: this.fine ? 0.06 : 0.085 },
    );
    this.grip = solid(mitten, this.studio.clay);
    this.thief.add(this.grip);
    return this.grip;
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
    from.set(state.trolleyX, layout.railY - 0.4, state.trolleyZ);
    to.set(0, 0, -0.272 * MODEL * size).applyQuaternion(santa.body).add(santa.at);
    this.swivel.position.copy(to);
    this.swivel.scale.setScalar(size);
    this.cable.position.copy(from).add(to).multiplyScalar(0.5);
    from.sub(to);
    this.cable.scale.set(0.85, Math.max(0.01, from.length()), 0.85);
    this.cable.quaternion.setFromUnitVectors(UP, from.normalize());
    this.swivel.quaternion.copy(this.cable.quaternion);

    this.thief.visible = thief.shown;
    if (!thief.shown) return;
    const { sleeve } = this;
    const grip = this.ensureGrip();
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
