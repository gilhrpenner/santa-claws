import { CylinderGeometry, Group, Mesh, SphereGeometry, TorusGeometry, Vector3 } from "three";
import { box, freeGeometry, Glue, group, solid } from "../kit/build";
import { Hose } from "../kit/hose";
import type { Studio } from "../kit/materials";
import { clamp, ease, mix, smooth } from "../kit/motion";
import { ball, drum, ring, sculpt, stick, type Lump } from "../kit/sculpt";
import { WAY, type Stage } from "../stage";
import type { Part } from "../world";

const SKIN = "#ffc39a";
const GREEN = "#2f9e44";
const DARK = "#17602c";
const CREAM = "#fff3dd";
const DOWN = new Vector3(0, -1, 0);
const goal = new Vector3();
const reach = new Vector3();

/** Small, furious, on a rope swing with a very large boxing glove. */
export class Elf implements Part {
  readonly root = new Group();
  private body = new Group();
  private head = new Group();
  private brows: Mesh[] = [];
  private lids: Mesh[] = [];
  private pupils: Mesh[] = [];
  private mouth: Mesh;
  private punch: Hose;
  private hold: Hose;
  private glove: Group;
  private mitt: Mesh;
  private legs: { hose: Hose; shoe: Mesh; side: number }[] = [];
  private hat: Hose;
  private bell: Mesh;
  private sway = 0;
  private ropes: Mesh;

  constructor(studio: Studio, fine: boolean) {
    const lod = fine ? 1 : 1.35;
    const { clay, lacquer, gold } = studio;
    const cloth = studio.make({ rough: 0.9, fuzz: "#a8f0a0", grain: 15, depth: 0.018 });
    const clothSoft = studio.make({ color: GREEN, rough: 0.9, fuzz: "#a8f0a0", grain: 15, depth: 0.018, rest: true });
    const tights = studio.make({
      rough: 0.8,
      depth: 0,
      rest: true,
      pattern: "diffuseColor.rgb = mix(vec3(0.75, 0.02, 0.05), vec3(1.0, 0.93, 0.8), band(vRest.y * 6.0, 0.5));",
    });

    const ropes = new Glue();
    const swing = new Glue().add(box(1.7, 0.14, 0.6, 0.06), "#b8722f", { p: [0, -0.62, 0] });
    for (const side of [-1, 1]) {
      ropes.add(new CylinderGeometry(0.04, 0.04, 1, 8), "#e8cfa0", { p: [side * 0.72, 0.5, 0] });
      swing.add(new SphereGeometry(0.09, 10, 8), "#e8cfa0", { p: [side * 0.72, -0.74, 0] });
    }

    const tunic: Lump[] = [
      { d: drum([0, -0.12, 0], 0.54, 0.42, 0.14, 0.3), color: GREEN },
      { d: ball([0, -0.1, 0.12], [0.45, 0.36, 0.38]), color: GREEN, melt: 0.15 },
      { d: ring([0, -0.18, 0.04], 0.45, 0.07), color: "#5b2f18", melt: 0.01 },
      { d: ball([0, -0.18, 0.51], [0.11, 0.1, 0.05]), color: "#ffc83d", melt: 0.01 },
    ];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      tunic.push({ d: ball([Math.sin(a) * 0.4, 0.3, Math.cos(a) * 0.38], [0.15, 0.09, 0.15]), color: "#d3202f", melt: 0.03 });
    }
    this.body.add(solid(sculpt(tunic, { min: [-0.75, -0.7, -0.7], max: [0.75, 0.5, 0.75], cell: 0.06 * lod }), cloth));

    const face = sculpt(
      [
        { d: ball([0, 0, 0], [0.54, 0.47, 0.46]), color: SKIN },
        { d: ball([0, -0.22, 0.12], [0.36, 0.24, 0.32]), color: SKIN, melt: 0.15 },
        { d: stick([-0.45, 0.02, 0], [-0.95, 0.2, -0.12], 0.15, 0.03), color: "#ff9f80", melt: 0.1 },
        { d: stick([0.45, 0.02, 0], [0.95, 0.2, -0.12], 0.15, 0.03), color: "#ff9f80", melt: 0.1 },
        { d: ball([0, -0.03, 0.5], [0.1, 0.09, 0.13]), color: "#ff8465", melt: 0.04 },
        { d: ball([-0.33, -0.14, 0.33], [0.14, 0.11, 0.1]), color: "#ff8f74", melt: 0.06 },
        { d: ball([0.33, -0.14, 0.33], [0.14, 0.11, 0.1]), color: "#ff8f74", melt: 0.06 },
      ],
      { min: [-1.05, -0.6, -0.6], max: [1.05, 0.55, 0.75], cell: 0.05 * lod },
    );
    this.head.position.set(0, 0.78, 0.08);
    this.head.add(solid(face, clay));
    const white = studio.make({ color: "#fffdf6", rough: 0.25, painted: false, depth: 0 });
    const ink = studio.make({ color: "#17121c", rough: 0.15, painted: false, depth: 0 });
    const eye = new SphereGeometry(0.15, 16, 12);
    const lid = new SphereGeometry(0.165, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const lidSkin = studio.make({ color: "#eda27c", rough: 0.6, painted: false, depth: 0 });
    for (const side of [-1, 1]) {
      const ballMesh = solid(eye, white, "none");
      ballMesh.position.set(side * 0.19, 0.09, 0.36);
      const pupil = solid(new SphereGeometry(0.066, 12, 8), ink, "none");
      pupil.position.set(side * 0.18, 0.08, 0.485);
      const top = solid(lid, lidSkin, "none");
      top.position.copy(ballMesh.position);
      const brow = solid(new Glue().add(box(0.34, 0.11, 0.12, 0.05), "#8a4b1e").geometry(), clay);
      this.lids.push(top);
      this.pupils.push(pupil);
      this.brows.push(brow);
      this.head.add(ballMesh, pupil, top, brow);
    }
    this.mouth = new Mesh(new TorusGeometry(0.13, 0.035, 8, 16, Math.PI), ink);
    this.mouth.position.set(0, -0.3, 0.42);
    this.head.add(this.mouth);

    const band = solid(new Glue().add(new TorusGeometry(0.47, 0.11, 10, 24), "#d3202f", { p: [0, 0.3, 0], r: [Math.PI / 2 - 0.1, 0, 0], s: [1, 0.92, 1] }).geometry(), cloth);
    this.hat = new Hose(clothSoft, (t) => mix(0.47, 0.05, t), 12, 16, 1.2);
    this.bell = solid(new SphereGeometry(0.12, 14, 10), gold, "cast");
    this.head.add(band, this.hat.mesh, this.bell);

    const shoe = sculpt(
      [
        { d: ball([0, -0.12, 0.12], [0.17, 0.14, 0.3]), color: DARK },
        { d: stick([0, -0.1, 0.36], [0, 0.1, 0.52], 0.09, 0.04), color: DARK, melt: 0.08 },
        { d: ball([0, 0.17, 0.52], 0.075), color: "#ffc83d", melt: 0.01 },
        { d: ring([0, 0.0, 0], 0.14, 0.07), color: CREAM, melt: 0.02 },
      ],
      { min: [-0.3, -0.35, -0.3], max: [0.3, 0.3, 0.68], cell: 0.045 * lod },
    );
    for (const side of [-1, 1]) {
      const hose = new Hose(tights, () => 0.115, 8, 10, 0.7);
      const foot = solid(shoe, clay);
      this.legs.push({ hose, shoe: foot, side });
      this.body.add(hose.mesh, foot);
    }

    this.punch = new Hose(clothSoft, () => 0.125, 14, 10, 1);
    this.hold = new Hose(clothSoft, () => 0.12, 8, 10, 1);
    this.mitt = solid(new SphereGeometry(0.17, 14, 10), studio.make({ color: SKIN, rough: 0.6, painted: false, depth: 0 }));
    const fist = sculpt(
      [
        { d: ball([0, -0.42, 0.02], [0.5, 0.46, 0.42]), color: "#e8202c" },
        { d: stick([0.18, -0.12, 0.34], [0.1, -0.48, 0.44], 0.15, 0.15), color: "#e8202c", melt: 0.05 },
        { d: drum([0, 0.04, 0], 0.27, 0.16, 0.06), color: CREAM, melt: 0.02 },
        { d: ring([0, -0.08, 0], 0.27, 0.05), color: "#ffc83d", melt: 0.01 },
      ],
      { min: [-0.7, -1, -0.6], max: [0.7, 0.3, 0.75], cell: 0.062 * lod },
    );
    this.glove = group(solid(fist, lacquer));
    this.body.add(this.punch.mesh, this.hold.mesh, this.mitt, this.glove, this.head);
    this.ropes = ropes.mesh(clay);
    this.ropes.position.y = -0.7;
    this.root.add(swing.mesh(clay), this.ropes, this.body);
    this.root.visible = false;
  }

  update(stage: Stage) {
    const { elf, time, santa, layout, dt } = stage;
    this.root.visible = elf.shown > 0.02;
    if (!this.root.visible) return;
    const size = layout.size * 0.98;
    const [wayX, wayZ] = WAY[elf.dir];
    // Which side of Santa he hangs on, seen from the front.
    const dir = wayX || Math.sign(santa.at.x - elf.at.x) || 1;
    const side = -dir;
    const rage = elf.windup;
    const s = 1 - elf.shove;
    const strike = elf.shove > 0 ? smooth(0, 0.24, s) * (1 - smooth(0.5, 1, s)) : 0;
    const shiver = Math.sin(time * 52) * 0.05 * smooth(0.3, 1, rage);

    this.sway = ease(this.sway, side * (rage * 0.16 - strike * 0.3), 10, dt);
    // Lowered from inside the roof, and pulled back up when he is done.
    const hidden = (1 - elf.shown) * (layout.railY + 2 - elf.at.y);
    this.root.position.set(elf.at.x + shiver, elf.at.y + hidden + Math.sin(time * 2.2) * 0.08, elf.at.z);
    // Half turned towards Santa, so his face still shows.
    this.root.rotation.set(0, wayZ ? dir * -wayZ * 0.95 : 0, this.sway + Math.sin(time * 1.7) * 0.03);
    this.root.scale.setScalar(size);
    // The ropes stop at the ceiling, whatever height he hangs at.
    this.ropes.scale.y = Math.max(0.1, (layout.railY + 0.8 - this.root.position.y) / size + 0.7);

    // Shoulder on Santa's side throws the punch.
    this.punch.a.set(-side * 0.32, 0.18, 0.12);
    const rest = goal.set(-side * 0.95, 0.02 + Math.sin(time * 3) * 0.05, 0.75);
    rest.x = mix(rest.x, side * 1.25, rage);
    rest.y = mix(rest.y, 0.72, rage);
    rest.z = mix(rest.z, -0.1, rage);
    if (strike > 0) {
      // Lands on whichever side of the belly faces him, just short of it: the glove is big.
      reach.copy(elf.at).sub(santa.at).setY(0).setLength(1.75 * layout.size).add(santa.at);
      reach.y += 0.25;
      this.root.updateMatrixWorld();
      rest.lerp(this.root.worldToLocal(reach), strike);
    }
    this.punch.d.copy(rest);
    this.punch.b.copy(this.punch.a).lerp(rest, 0.3);
    this.punch.b.y -= 0.34 * (1 - strike);
    this.punch.b.x -= side * 0.3 * rage;
    this.punch.c.copy(rest).lerp(this.punch.a, 0.35);
    this.punch.c.y -= 0.2 * (1 - strike);
    this.punch.update();
    this.glove.position.copy(rest);
    goal.set(-side, mix(-0.15, 0.25, rage) * (1 - strike), 0.25);
    if (strike > 0.2) goal.copy(this.punch.end);
    goal.normalize();
    this.glove.quaternion.setFromUnitVectors(DOWN, goal);
    this.glove.scale.setScalar(1 + 0.22 * rage + 0.3 * strike);

    this.hold.a.set(side * 0.32, 0.18, 0.1);
    this.hold.d.set(side * 0.7, 0.72, 0.1);
    this.hold.b.set(side * 0.72, 0.1, 0.2);
    this.hold.c.set(side * 0.8, 0.45, 0.2);
    this.hold.update();
    this.mitt.position.copy(this.hold.d);

    for (const { hose, shoe, side } of this.legs) {
      const kick = Math.sin(time * 4 + side) * 0.12 + strike * 0.3;
      hose.a.set(side * 0.22, -0.45, 0.15);
      hose.b.set(side * 0.26, -0.45, 0.55);
      hose.c.set(side * 0.28, -0.6, 0.62);
      hose.d.set(side * 0.28 - side * strike * 0.3, -0.98 + kick * 0.4, 0.55 + kick);
      hose.update();
      shoe.position.copy(hose.d);
      shoe.rotation.set(-kick, side * 0.3, 0);
    }

    this.head.rotation.set(0.05 + rage * 0.12, -side * 0.42, side * rage * 0.12);
    this.brows.forEach((brow, i) => {
      const side = i ? 1 : -1;
      brow.position.set(side * 0.2, 0.26 - rage * 0.05, 0.46);
      brow.rotation.set(0, side * 0.25, side * (0.38 + rage * 0.25));
    });
    for (const lid of this.lids) lid.rotation.x = mix(-0.15, 0.25, clamp(rage));
    this.pupils.forEach((pupil, i) => {
      pupil.position.x = (i ? 0.19 : -0.19) - side * 0.03;
    });
    this.mouth.scale.set(1 + strike * 0.3, 1 - strike * 1.6, 1);

    this.hat.a.set(0, 0.28, -0.02);
    this.hat.b.set(0, 0.8, -0.05);
    this.hat.d.set(side * (0.55 - strike * 0.9) + Math.sin(time * 3) * 0.05, 1.02 - rage * 0.1, -0.15);
    this.hat.c.set(this.hat.d.x * 0.5, 1.12, -0.12);
    this.hat.update();
    this.bell.position.copy(this.hat.d);
  }

  dispose() {
    freeGeometry(this.root);
  }
}
