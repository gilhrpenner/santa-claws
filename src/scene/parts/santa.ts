import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { freeGeometry, Glue, group, solid } from "../kit/build";
import { Floppy, Hose } from "../kit/hose";
import type { Studio } from "../kit/materials";
import { clamp, ease, mix, seeded, smooth, Spring } from "../kit/motion";
import { ball, block, drum, ring, sculpt, stick, type Lump, type V3 } from "../kit/sculpt";
import { poseFor, REST, type Posture } from "../posture";
import { HIP, INNER_X, INNER_Z, JACKPOT, PRESENT, type Stage } from "../stage";

export const SKIN = "#ffae84";
const BLUSH = "#ff7a5e";
export const CREAM = "#fff4e0";
const RED = "#d81e2c";
const BOOT = "#2c2a3c";
const MITTEN = "#1f8a56";
const DOWN = new Vector3(0, -1, 0);
const HEAD: V3 = [0, 1.42, 0.3];

const KEYS = Object.keys(REST) as (keyof Posture)[];
/** Hands and feet wobble like rubber; the face snaps between looks. */
const isLimb = (key: string) => key.startsWith("hand") || key.startsWith("foot");

const world = new Vector3();
const local = new Vector3();
const scratch = new Vector3();
const inverse = new Quaternion();

/** A bouncy point. */
class Bob {
  readonly x = new Vector3(1.2, 1.5, 0);
  readonly goal = new Vector3();
  private v = new Vector3();
  constructor(private stiffness: number, private damping: number) {}
  step(dt: number) {
    const n = Math.max(1, Math.ceil(dt * 120));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v.multiplyScalar(1 - this.damping * h);
      this.v.addScaledVector(this.goal, this.stiffness * h).addScaledVector(this.x, -this.stiffness * h);
      this.x.addScaledVector(this.v, h);
    }
  }
}

export class Santa {
  readonly root = new Group();
  private body = new Group();
  private head = new Group();
  private springs = new Map<keyof Posture, Spring>(
    KEYS.map((key) => [key, new Spring(REST[key], isLimb(key) ? 230 : 300, isLimb(key) ? 17 : 26)]),
  );
  private goal: Posture = { ...REST };
  private now: Posture = { ...REST };

  private arms: { hose: Hose; end: Group; side: number }[] = [];
  private legs: { hose: Hose; end: Group; side: number }[] = [];
  private torso: Mesh;
  private boxers: Group;
  private beard: Floppy;
  private beardSide = new Spring(0, 70, 6);
  private beardLift = new Spring(0, 80, 7);
  private tash: Mesh;
  private hat: Hose;
  private bobble: Mesh;
  /** Bends and tip of the hat, in body space. The tip is the loosest. */
  private hatB = new Bob(150, 15);
  private hatC = new Bob(110, 10);
  private hatD = new Bob(95, 7.5);
  private hatSide = 1;
  /** 1 while mittens and hat are glued to a present. */
  private glue = 0;
  private brows: Mesh[] = [];
  private eyes: { root: Group; ball: Mesh; pupil: Group; spiral: Mesh; lid: Mesh; under: Mesh }[] = [];
  private cheeks: Mesh[] = [];
  private mouth: Mouth;
  private stars: Group;
  private coalLump: Mesh;
  private skin;
  private white;
  private skinBase = new Color("#fff");
  private flushed = new Color("#ff6a50");
  private sooty = new Color("#4a4450");
  private smudge: MeshBasicMaterial;
  private smudges = new Group();
  private hatCoal: Mesh;
  private belly = new Spring(1, 90, 7);
  private blinkIn = 2;
  private blink = 0;
  private scratch = new Vector3();

  constructor(studio: Studio, fine: boolean) {
    const lod = fine ? 1 : 1.35;
    this.skin = studio.make({ rough: 0.6, grain: 6, depth: 0.02 });
    this.white = studio.make({ rough: 0.95, fuzz: "#fff3dc", grain: 9, depth: 0.05, rest: true });
    const fluff = studio.fluff;
    const clay = studio.clay;
    const felt = studio.make({ color: RED, rough: 0.9, fuzz: "#ff8a7a", grain: 16, depth: 0.02, rest: true });
    const stripes = studio.make({
      rough: 0.8,
      fuzz: "#ffd8c8",
      grain: 14,
      depth: 0.012,
      pattern: /* glsl */ `{
        float turn = atan(vRest.x, vRest.z) / 6.2831853;
        float s = band(turn * 11.0 + vRest.y * 0.55, 0.5);
        diffuseColor.rgb *= mix(vec3(0.72, 0.012, 0.03), vec3(1.0, 0.93, 0.82), s);
      }`,
    });

    this.torso = solid(
      sculpt(
        [
          { d: ball([0, -0.16, 0.14], [1.36, 1.06, 1.12]), color: SKIN },
          { d: ball([0, 0.62, 0], [0.88, 0.62, 0.68]), color: SKIN, melt: 0.5 },
          { d: ball([-0.86, 0.6, 0.1], 0.3), color: SKIN, melt: 0.3 },
          { d: ball([0.86, 0.6, 0.1], 0.3), color: SKIN, melt: 0.3 },
          { d: ball([0, -0.26, 1.27], [0.11, 0.09, 0.14]), color: "#dd7f58", melt: 0.1, cut: true },
        ],
        { min: [-1.55, -1.35, -1.15], max: [1.55, 1.4, 1.5], cell: 0.085 * lod },
      ),
      this.skin,
    );

    const shorts = sculpt(
      [
        { d: ball([0, -0.86, 0.03], [1.42, 0.8, 1.2]), color: "#fff" },
        { d: stick([-0.62, -1.05, 0.06], [-0.74, -1.42, 0.14], 0.54, 0.6), color: "#fff", melt: 0.2 },
        { d: stick([0.62, -1.05, 0.06], [0.74, -1.42, 0.14], 0.54, 0.6), color: "#fff", melt: 0.2 },
        { d: block([0, 0.52, 0], [2, 1, 2], 0.02), color: "#fff", melt: 0.04, cut: true },
        { d: block([0, -2.42, 0], [2, 0.85, 2], 0.02), color: "#fff", melt: 0.06, cut: true },
      ],
      { min: [-1.65, -1.75, -1.35], max: [1.65, -0.3, 1.45], cell: 0.075 * lod },
    );
    const band = new Glue()
      .add(new TorusGeometry(1.3, 0.1, 10, 40), CREAM, { p: [0, -0.5, 0.06], r: [Math.PI / 2, 0, 0], s: [1.03, 0.89, 1.25] })
      .add(new TorusGeometry(1.315, 0.055, 8, 40), "#b3202b", { p: [0, -0.51, 0.06], r: [Math.PI / 2, 0, 0], s: [1.05, 0.91, 0.8] })
      .mesh(clay);
    this.boxers = group(solid(shorts, stripes), band);

    const mitten = sculpt(
      [
        { d: ball([0, -0.27, 0.02], [0.27, 0.32, 0.2]), color: MITTEN },
        { d: stick([0.12, -0.16, 0.08], [0.31, -0.3, 0.14], 0.1, 0.11), color: MITTEN, melt: 0.1 },
        { d: ring([0, 0.0, 0], 0.17, 0.11), color: CREAM, melt: 0.02 },
      ],
      { min: [-0.4, -0.7, -0.35], max: [0.5, 0.2, 0.4], cell: 0.045 * lod },
    );
    const boot = sculpt(
      [
        { d: drum([0, -0.13, 0], 0.27, 0.24, 0.06), color: BOOT },
        { d: ball([0, -0.33, 0.25], [0.32, 0.25, 0.46]), color: BOOT, melt: 0.16 },
        { d: ball([0, -0.5, 0.21], [0.35, 0.1, 0.52]), color: "#14121f", melt: 0.02 },
        { d: ring([0, 0.1, 0], 0.25, 0.14), color: CREAM, melt: 0.02 },
      ],
      { min: [-0.5, -0.7, -0.5], max: [0.5, 0.35, 0.85], cell: 0.05 * lod },
    );
    const limb = studio.make({ color: SKIN, rough: 0.6, grain: 6, depth: 0.02, rest: true });
    for (const side of [-1, 1]) {
      const arm = new Hose(limb, (t) => mix(0.25, 0.185, t), 16, 12);
      const hand = solid(mitten, clay);
      hand.scale.set(side * 1.3, 1.3, 1.3);
      const wrist = group(hand);
      this.arms.push({ hose: arm, end: wrist, side });
      const leg = new Hose(limb, (t) => mix(0.27, 0.2, t), 10, 12);
      const shoe = solid(boot, clay);
      const ankle = group(shoe);
      this.legs.push({ hose: leg, end: ankle, side });
      this.body.add(arm.mesh, wrist, leg.mesh, ankle);
    }

    this.coalLump = solid(coal(0.42), studio.make({ rough: 0.35, grain: 5, depth: 0.03 }));
    this.coalLump.visible = false;

    this.body.add(this.torso, this.boxers, this.coalLump);

    // Head.
    const face = sculpt(
      [
        { d: ball([0, 0.08, 0], [0.86, 0.84, 0.76]), color: SKIN },
        { d: ball([-0.9, -0.02, -0.02], [0.17, 0.25, 0.14]), color: BLUSH, melt: 0.12 },
        { d: ball([0.9, -0.02, -0.02], [0.17, 0.25, 0.14]), color: BLUSH, melt: 0.12 },
        { d: ball([0, -0.3, 0.3], [0.62, 0.42, 0.48]), color: SKIN, melt: 0.3 },
      ],
      { min: [-1.15, -0.95, -0.85], max: [1.15, 1.0, 0.95], cell: 0.075 * lod },
    );
    this.head.position.set(...HEAD);
    this.head.add(solid(face, this.skin));

    const nose = solid(new SphereGeometry(0.25, 24, 18), studio.make({ color: "#f0533f", rough: 0.42, coat: 0.5, painted: false, depth: 0 }));
    nose.position.set(0, -0.06, 0.86);
    nose.scale.set(1.12, 0.94, 0.95);
    this.head.add(nose);

    const cheek = new SphereGeometry(0.3, 20, 16);
    const cheekSkin = studio.make({ color: "#ff8468", rough: 0.6, painted: false, grain: 6, depth: 0.015 });
    for (const side of [-1, 1]) {
      const mesh = solid(cheek, cheekSkin);
      mesh.position.set(side * 0.55, -0.16, 0.52);
      mesh.scale.set(1, 0.8, 0.6);
      this.cheeks.push(mesh);
      this.head.add(mesh);
    }

    const whites = studio.make({ color: "#fffdf6", rough: 0.25, painted: false, depth: 0 });
    const ink = studio.make({ color: "#17121c", rough: 0.12, painted: false, depth: 0 });
    const shine = studio.glowing("#ffffff", 1.1);
    const lidSkin = studio.make({ color: "#f2946c", rough: 0.6, painted: false, grain: 6, depth: 0.015 });
    const spiral = studio.own(new MeshBasicMaterial({ map: spiralTexture(studio), transparent: true, depthWrite: false }));
    const eyeball = new SphereGeometry(0.27, 24, 18);
    const lid = new SphereGeometry(0.295, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    const pupilShape = new SphereGeometry(0.135, 18, 14);
    const glint = new SphereGeometry(0.036, 10, 8);
    for (const side of [-1, 1]) {
      const root = new Group();
      root.position.set(side * 0.31, 0.25, 0.6);
      const white = solid(eyeball, whites, "receive");
      const pupil = new Group();
      const dot = solid(pupilShape, ink, "none");
      dot.position.z = 0.2;
      dot.scale.z = 0.62;
      const spark = solid(glint, shine, "none");
      spark.position.set(0.045, 0.05, 0.254);
      pupil.add(dot, spark);
      const dizzy = new Mesh(spiralPatch(), spiral);
      const top = solid(lid, lidSkin, "none");
      const under = solid(lid, lidSkin, "none");
      root.add(white, pupil, dizzy, top, under);
      root.scale.set(1.12, 1.26, 0.95);
      this.eyes.push({ root, ball: white, pupil, spiral: dizzy, lid: top, under });
      this.head.add(root);
    }

    const brow = sculpt(
      [
        { d: stick([-0.24, -0.02, 0], [0.02, 0.05, 0.03], 0.1, 0.13), color: CREAM },
        { d: stick([0.02, 0.05, 0.03], [0.3, -0.03, -0.04], 0.13, 0.08), color: CREAM, melt: 0.06 },
        { d: ball([0.12, 0.13, 0], 0.09), color: CREAM, melt: 0.04 },
        { d: ball([-0.12, 0.09, 0.02], 0.1), color: CREAM, melt: 0.04 },
      ],
      { min: [-0.42, -0.2, -0.2], max: [0.45, 0.3, 0.24], cell: 0.036 * lod },
    );
    for (const side of [-1, 1]) {
      const mesh = solid(brow, fluff);
      mesh.scale.set(side * 1.22, 1.25, 1.1);
      this.brows.push(mesh);
      this.head.add(mesh);
    }

    // Moustache and beard: rows of melted scoops, like whipped cream.
    const tash: Lump[] = [];
    for (const side of [-1, 1])
      tash.push(
        { d: stick([side * 0.1, -0.27, 0.9], [side * 0.42, -0.34, 0.8], 0.17, 0.16), color: CREAM, melt: 0.08 },
        { d: stick([side * 0.42, -0.34, 0.8], [side * 0.76, -0.22, 0.58], 0.15, 0.07), color: CREAM, melt: 0.1 },
      );
    this.tash = solid(sculpt(tash, { min: [-1, -0.62, 0.3], max: [1, 0.05, 1.2], cell: 0.05 * lod }), fluff);
    this.head.add(this.tash);

    const scoops: Lump[] = [
      { d: ball([0, -0.72, 0.42], [0.84, 0.62, 0.4]), color: CREAM },
    ];
    const rows: [number, number, number, number, number][] = [
      [-0.12, 0.92, 0.2, 2, 0.2],
      [-0.42, 0.9, 0.36, 2, 0.24],
      [-0.72, 0.8, 0.6, 4, 0.25],
      [-0.98, 0.52, 0.68, 4, 0.24],
      [-1.2, 0.18, 0.68, 2, 0.21],
    ];
    for (const [y, half, z, count, r] of rows)
      for (let i = 0; i < count; i++) {
        const u = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
        scoops.push({ d: ball([u * half, y, z - u * u * 0.26], r), color: CREAM, melt: 0.07 });
      }
    const beard = solid(
      sculpt(scoops, { min: [-1.3, -1.55, -0.2], max: [1.3, 0.2, 1.1], cell: 0.056 * lod, crease: 0.42 }),
      this.white,
    );
    this.beard = new Floppy(beard, -0.25, 1.35);
    this.head.add(beard);

    this.mouth = new Mouth(studio);
    this.mouth.root.position.set(0, -0.6, 0.9);
    this.head.add(this.mouth.root);

    // Hat.
    const rand = seeded(7);
    const brim: Lump[] = [];
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * Math.PI * 2;
      brim.push({
        d: ball([Math.sin(a) * 0.76, 0.03 * (rand() - 0.5), Math.cos(a) * 0.7], 0.215 + rand() * 0.02),
        color: CREAM,
        melt: 0.07,
      });
    }
    const brimMesh = solid(
      sculpt(brim, { min: [-1.1, -0.35, -1.05], max: [1.1, 0.35, 1.05], cell: 0.062 * lod }),
      fluff,
    );
    brimMesh.position.set(0, 0.8, -0.06);
    brimMesh.rotation.x = -0.24;
    // Twice as long as any sensible hat: it is his third arm.
    this.hat = new Hose(felt, (t) => 0.17 + 0.6 * (1 - t) ** 2.3 + 0.03 * Math.sin(t * 16) * (1 - t), 30, 20, 3.4);
    const pom: Lump[] = [{ d: ball([0, 0, 0], 0.2), color: CREAM }];
    for (let i = 0; i < 12; i++) {
      const y = 1 - (2 * (i + 0.5)) / 12;
      const a = i * 2.4;
      const r = Math.sqrt(1 - y * y);
      pom.push({ d: ball([Math.cos(a) * r * 0.17, y * 0.17, Math.sin(a) * r * 0.17], 0.12), color: CREAM, melt: 0.04 });
    }
    this.bobble = solid(
      sculpt(pom, { min: [-0.35, -0.35, -0.35], max: [0.35, 0.35, 0.35], cell: 0.045 * lod }),
      fluff,
    );
    this.bobble.scale.setScalar(1.5);
    this.head.add(brimMesh);
    this.body.add(this.hat.mesh, this.bobble);

    // Coal dust: a few thumbprints on nose, brow and belly, and one lump that stayed on his hat.
    this.smudge = studio.own(new MeshBasicMaterial({ map: studio.textures.puff, color: "#1d1a24", transparent: true, depthWrite: false }));
    const print = new PlaneGeometry(1, 1);
    for (const [x, y, z, w, h, turn] of [
      [0.03, -0.02, 1.16, 0.36, 0.28, 0.3], [-0.62, -0.12, 0.94, 0.5, 0.34, -0.4], [0.68, -0.02, 0.9, 0.4, 0.3, 0.7],
    ] as const) {
      const mark = new Mesh(print, this.smudge);
      mark.position.set(x, y, z);
      mark.rotation.set(0, Math.atan2(x, 1), turn);
      mark.scale.set(w, h, 1);
      this.smudges.add(mark);
    }
    this.hatCoal = solid(coal(0.24), studio.make({ rough: 0.35, grain: 5, depth: 0.03 }));
    this.hatCoal.position.set(-0.28, 1.44, 0.3);
    this.hatCoal.rotation.set(0.4, 0.3, 0.5);
    this.head.add(this.smudges, this.hatCoal);

    this.stars = new Group();
    const starGlow = studio.glowing("#ffd45a", 1.7);
    const starShape = star3d();
    for (let i = 0; i < 4; i++) this.stars.add(new Mesh(starShape, starGlow));
    this.head.add(this.stars);

    this.body.add(this.head);
    this.root.add(this.body);
  }

  update(stage: Stage) {
    const { dt, time, santa } = stage;
    const { now, goal } = this;
    poseFor(stage, goal);
    for (const key of KEYS) now[key] = this.springs.get(key)!.step(goal[key], dt);

    this.root.position.copy(santa.at);
    this.root.quaternion.copy(santa.body);
    this.root.scale.setScalar(stage.layout.size);
    inverse.copy(santa.body).invert();
    const { squash, press } = santa;
    const flatX = press * Math.abs(santa.pressX) * 0.13;
    const flatZ = press * Math.abs(santa.pressZ) * 0.13;
    this.body.position.y = HIP;
    this.body.scale.set(1 + squash * 0.35 - flatX + flatZ * 0.5, 1 - squash * 0.55, 1 + squash * 0.35 - flatZ + flatX * 0.5);
    this.body.rotation.set(now.lean, now.twist, now.sway);

    const breath = Math.sin(time * 1.9) * 0.014;
    const jelly = this.belly.step(1 + now.inflate * 0.2 + breath + Math.abs(santa.v.y) * 0.004, dt);
    this.torso.scale.set(jelly, mix(1, jelly, 0.5), jelly);
    this.boxers.scale.set(mix(1, jelly, 0.75), 1, mix(1, jelly, 0.8));

    this.face(stage);
    this.limbs(stage);
    this.trailing(stage);

    const flush = clamp(now.flush);
    this.skin.color.copy(this.skinBase).lerp(this.flushed, flush * 0.5);
    this.white.color.set("#fff").lerp(this.sooty, stage.soot * 0.5);
    this.smudge.opacity = stage.soot * 0.9;
    this.smudges.visible = stage.soot > 0.02;
    this.hatCoal.visible = stage.soot > 0.02;

    const holdingCoal = stage.phase === "coal" && stage.since > 0.3;
    this.coalLump.visible = holdingCoal;
    if (holdingCoal) {
      const pop = clamp((stage.since - 0.3) / 0.14);
      const cuddle = smooth(1.15, 1.4, stage.since);
      this.coalLump.position.set(0, -0.16 + cuddle * 0.42 + (1 - pop) * 1.6, 1.66 - cuddle * 0.1);
      this.coalLump.rotation.set(0.3, time * 0.25, 0.2);
    }
  }

  /** Keeps a point of his inside the glass, in whatever direction he happens to hang. */
  private inside(stage: Stage, p: Vector3, room: number) {
    const { santa, layout: { size } } = stage;
    world.copy(p).setY(p.y + HIP).multiplyScalar(size).applyQuaternion(santa.body).add(santa.at);
    const x = clamp(world.x, room - INNER_X - 0.2, INNER_X + 0.2 - room);
    const z = clamp(world.z, room - INNER_Z - 0.2, INNER_Z + 0.25 - room);
    if (x === world.x && z === world.z) return p;
    world.set(x, world.y, z).sub(santa.at).applyQuaternion(inverse).divideScalar(size);
    return p.set(world.x, world.y - HIP, world.z);
  }

  private limbs(stage: Stage) {
    const { now, scratch } = this;
    const { hug, dt, santa, layout: { size } } = stage;
    const holding = stage.carry !== "nothing" && stage.grip > 0.5;
    this.glue = ease(this.glue, holding ? 1 : 0, holding ? 26 : 16, dt);
    const tier = stage.slots.find((slot) => slot.held > 0.5)?.tier ?? 2;
    const wide = (stage.carry === "jackpot" ? JACKPOT.w : PRESENT[tier][0]) / size / 2;

    for (const { hose, end, side } of this.arms) {
      const left = side < 0;
      hose.a.set(side * 0.86, 0.6, 0.12);
      hose.d.set(left ? now.handLx : now.handRx, left ? now.handLy : now.handRy, left ? now.handLz : now.handRz);
      if (this.glue > 0.01) {
        scratch.set(side * (wide + 0.2), hug.y - HIP + mix(-0.12, -0.12, santa.dive), hug.z + mix(0.16, 0.12, santa.dive));
        hose.d.lerp(scratch, this.glue);
      }
      this.inside(stage, hose.d, 0.32 * size);
      const length = hose.a.distanceTo(hose.d);
      const slack = Math.max(0, 1.5 - length) * 0.5;
      const bow = Math.max(now.bow, this.glue * 0.45);
      const climb = Math.max(0, hose.d.y - 0.9);
      // Elbows bow outwards and a little down, never into the belly or the beard.
      hose.b.set(side * (1.28 + slack * 0.7 + 0.45 * bow), 0.52 - slack * 0.3 + climb * 0.28, 0.2 + hose.d.z * 0.18);
      hose.c.copy(hose.d).lerp(hose.a, 0.32);
      hose.c.x += side * (0.18 + slack * 0.7 + 0.62 * bow);
      hose.c.z += 0.12 * bow;
      hose.c.y -= 0.12 + slack * 0.35 - climb * 0.12;
      this.inside(stage, hose.b, 0.25 * size);
      this.inside(stage, hose.c, 0.25 * size);
      hose.thickness = clamp(1.25 - (length - 1.1) * 0.2, 0.82, 1.15);
      hose.update();
      end.position.copy(hose.d);
      end.quaternion.setFromUnitVectors(DOWN, hose.end);
    }
    for (const { hose, end, side } of this.legs) {
      const left = side < 0;
      hose.a.set(side * 0.6, -1.12, 0.1);
      hose.d.set(left ? now.footLx : now.footRx, left ? now.footLy : now.footRy, left ? now.footLz : now.footRz);
      this.inside(stage, hose.d, 0.4 * size);
      hose.b.set(side * 0.66, -1.5, 0.18);
      hose.c.copy(hose.d);
      hose.c.y += 0.28;
      hose.c.z += 0.06;
      hose.update();
      end.position.copy(hose.d);
      // Toes point out and follow about half of the leg's bend.
      scratch.copy(hose.end).lerp(DOWN, 0.45).normalize();
      end.quaternion.setFromUnitVectors(DOWN, scratch);
      end.rotateY(side * 0.35);
    }
  }

  private face(stage: Stage) {
    const { now } = this;
    const { dt, time } = stage;
    this.head.rotation.set(now.nod, now.turn, now.roll);
    this.head.scale.setScalar(1 + now.puff * 0.07);

    this.blinkIn -= dt;
    if (this.blinkIn < 0) {
      this.blinkIn = 1.8 + ((time * 7.3) % 3);
      this.blink = 1;
    }
    this.blink = Math.max(0, this.blink - dt * 7);
    const lidOpen = clamp(now.lid, 0, 1.1) * (1 - Math.sin(this.blink * Math.PI));
    const dizzy = clamp((stage.dizzy - 0.3) * 4) * (stage.charge > 0.25 ? 0 : 1);
    const active = stage.phase === "aiming" || stage.phase === "risking" ? dizzy : 0;
    this.eyes.forEach((eye, i) => {
      const side = i ? 1 : -1;
      eye.lid.rotation.set(mix(1.32, -1.05, lidOpen ** 0.68), 0, -side * clamp(now.brow, -1, 1) * 0.3, "ZXY");
      eye.under.rotation.set(Math.PI + mix(0.75, -0.55, clamp(now.squint)), 0, 0);
      const x = clamp(now.lookX - this.head.rotation.y * 0.5, -1, 1);
      eye.pupil.rotation.set(-clamp(now.lookY, -1, 1) * 0.42, x * 0.48, 0);
      const pupil = clamp(now.pupil, 0.45, 1.5);
      eye.pupil.scale.set(pupil, pupil, 1);
      eye.pupil.visible = active < 0.5 && lidOpen > 0.2;
      eye.spiral.visible = active >= 0.5;
      eye.spiral.rotation.z = -time * 7 * side;
    });
    this.brows.forEach((brow, i) => {
      const side = i ? 1 : -1;
      brow.position.set(side * (0.36 - 0.02 * now.brow), 0.58 + now.browLift * 0.16 - Math.max(0, now.brow) * 0.05, 0.93);
      brow.rotation.set(0, side * 0.35, side * now.brow * 0.46);
    });
    this.cheeks.forEach((cheek, i) => {
      const side = i ? 1 : -1;
      const puff = now.puff;
      const grin = Math.max(0, now.mouthCurve) * 0.1;
      cheek.position.set(side * (0.55 + puff * 0.13), -0.16 + grin, 0.5 + puff * 0.14);
      cheek.scale.set(1 + puff * 0.55, 0.8 + puff * 0.62, 0.6 + puff * 0.6);
    });
    this.tash.position.y = now.mouthOpen * 0.09 + Math.max(0, now.mouthCurve) * 0.03;
    this.tash.scale.set(1 - now.puff * 0.1, 1 + now.mouthCurve * 0.12, 1);
    this.mouth.update(now.mouthOpen, now.mouthWide, now.mouthCurve);

    this.stars.visible = active > 0.2;
    if (this.stars.visible)
      this.stars.children.forEach((child, i) => {
        const a = time * 4.2 + (i / 4) * Math.PI * 2;
        child.position.set(Math.cos(a) * 1.25, 1.05 + Math.sin(a * 2) * 0.1, Math.sin(a) * 1.05);
        child.rotation.set(0, Math.sin(time * 5 + i) * 0.7, time * 2 + i);
        child.scale.setScalar(0.19 * active);
      });
  }

  private trailing(stage: Stage) {
    const { dt, santa, time, hug, layout: { size } } = stage;
    const { now, head, hat, hatB, hatC, hatD } = this;
    // What the swing does to loose things, felt in his own space.
    local.copy(santa.v).multiplyScalar(-0.045).addScaledVector(santa.a, -0.016).applyQuaternion(inverse).clampLength(0, 1.3);
    const upright = 1 - santa.dive;
    this.beardSide.step(local.x + Math.sin(time * 1.6) * 0.03, dt);
    this.beardLift.step(now.beard + clamp(local.y, -0.2, 1) * 0.6 + clamp(local.z, 0, 1) * 0.5, dt);
    this.beard.update(clamp(this.beardSide.x, -0.9, 0.9), clamp(this.beardLift.x, -0.1, 1.05), 1 + now.mouthOpen * 0.06);

    // At rest it flops over one ear and hangs to his shoulder. A good swing changes the ear.
    if (Math.abs(local.x) > 0.4) this.hatSide = Math.sign(local.x);
    const s = this.hatSide;
    const lift = clamp(now.hat);
    const crown = hat.a.set(0, 0.62, -0.08).applyQuaternion(head.quaternion).add(head.position);
    const loft = clamp(local.y, -0.3, 1.2) * upright;
    hatB.goal.set(0.2 * s, 1.55, -0.12).applyQuaternion(head.quaternion).add(head.position);
    hatC.goal.set(1.55 * s + local.x * 0.9, 2.95 + loft * 0.9, 0.05 + local.z * 0.7);
    hatD.goal.set(1.5 * s + local.x * 1.5, 1.12 + loft * 2.1 + Math.abs(local.x) * 0.4, 0.45 + local.z * 1.2);
    if (lift > 0) {
      // Up and working: out over his brow, then down to a tip that can point and pinch.
      const { hatX: x, hatY: y, hatZ: z } = now;
      hatB.goal.lerp(scratch.set(crown.x + x * 0.15, crown.y + 0.85, crown.z + 0.1 + z * 0.12), lift);
      hatC.goal.lerp(scratch.set(x * 0.6, Math.max(y + 0.55, crown.y + 0.9), crown.z + z * 0.62), lift);
      hatD.goal.lerp(scratch.set(x, y, z), lift);
    }
    if (santa.dive > 0.02 && this.glue < 0.98) {
      // Head down it opens like the third arm of a claw.
      const { hatZ: z, hatY: y } = now;
      const k = smooth(0.15, 0.6, santa.dive) * lift;
      hatB.goal.lerp(scratch.set(0, crown.y + 0.72, crown.z + 0.1), k);
      hatC.goal.lerp(scratch.set(0, crown.y + 0.5, z + 0.3), k);
      hatD.goal.lerp(scratch.set(0, y + 0.25, z), k);
    }
    for (const bob of [hatB, hatC, hatD]) bob.step(dt);
    hat.b.copy(hatB.x);
    hat.c.copy(hatC.x);
    hat.d.copy(hatD.x);
    if (this.glue > 0.01) {
      // Shut: over the front of the present, tip hooked underneath. Upright, it goes round
      // the side of his face first, like a scarf.
      const { glue } = this;
      const down = smooth(0.25, 0.85, santa.dive);
      const deep = (stage.carry === "jackpot" ? JACKPOT.w : 1.02) / size / 2;
      const y = hug.y - HIP;
      const front = hug.z + deep;
      hat.b.lerp(scratch.set(mix(1.75 * s, 0, down), mix(2.75, crown.y + 0.42, down), mix(0.15, 0.95, down)), glue);
      hat.c.lerp(scratch.set(mix(1.75 * s, 0, down), mix(0.5, y - 0.1, down), mix(front + 0.05, front + 1.0, down)), glue);
      hat.d.lerp(scratch.set(mix(-0.24 * s, 0, down), y + mix(-0.26, 0.42, down), front + 0.24), glue);
      hatB.x.copy(hat.b);
      hatC.x.copy(hat.c);
      hatD.x.copy(hat.d);
    }
    this.inside(stage, hat.b, 0.35 * size);
    this.inside(stage, hat.c, 0.25 * size);
    this.inside(stage, hat.d, 0.3 * size);
    hat.thickness = mix(1, 0.84, santa.dive);
    hat.update();
    this.bobble.position.copy(hat.d).addScaledVector(hat.end, 0.2);
    this.bobble.quaternion.setFromUnitVectors(DOWN, hat.end);
  }

  dispose() {
    freeGeometry(this.root);
  }
}

/** A flat, bendy mouth: dark inside, teeth on top, tongue below. Redrawn from three numbers. */
class Mouth {
  readonly root = new Group();
  private lips: BufferGeometry[] = [];
  private static N = 18;

  constructor(studio: Studio) {
    const layer = (color: string, z: number) => {
      const n = Mouth.N;
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(new Float32Array((n + 1) * 6), 3).setUsage(35048));
      const index: number[] = [];
      for (let i = 0; i < n; i++) {
        const a = i * 2;
        index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
      geometry.setIndex(index);
      const mesh = new Mesh(geometry, studio.own(new MeshBasicMaterial({ color })));
      mesh.position.z = z;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.lips.push(geometry);
    };
    layer("#3a0b12", 0);
    layer("#e8604f", 0.012);
    layer("#fff6e4", 0.024);
  }

  update(open: number, wide: number, curve: number) {
    const w = 0.44 * Math.max(0.15, wide);
    const o = Math.max(0, open);
    const n = Mouth.N;
    const [dark, tongue, teeth] = this.lips;
    const put = (geometry: BufferGeometry, i: number, x: number, top: number, bottom: number) => {
      const p = geometry.attributes.position as BufferAttribute;
      // Wrap around the beard so the corners do not float.
      const z = -x * x * 0.55;
      p.setXYZ(i * 2, x, Math.max(top, bottom), z);
      p.setXYZ(i * 2 + 1, x, bottom, z);
    };
    for (let i = 0; i <= n; i++) {
      const u = (i / n) * 2 - 1;
      const round = Math.sqrt(Math.max(0, 1 - u * u));
      const bend = curve * 0.17 * (u * u - 0.45) * wide;
      const thick = 0.035 * round;
      const top = bend + thick + o * 0.1 * round;
      const bottom = bend - thick - o * (0.42 + 0.06 * Math.max(0, curve)) * round;
      const x = u * w;
      put(dark!, i, x, top, bottom);
      const mid = mix(bottom, top, 0.42) - 0.2 * u * u * o;
      put(tongue!, i, x * 0.72, o > 0.12 ? Math.min(mid, bottom + o * 0.2) : bottom, bottom + 0.02 * round);
      const tooth = o > 0.12 && Math.abs(u) < 0.92 ? clamp(o * 0.3, 0, 0.11) * round : 0;
      put(teeth!, i, x * 0.86, top - 0.012, top - 0.012 - tooth);
    }
    for (const geometry of this.lips) geometry.attributes.position!.needsUpdate = true;
    this.lips[1]!.computeBoundingSphere();
  }
}

export function coal(size: number) {
  const rand = seeded(31);
  const lumps: Lump[] = [{ d: block([0, 0, 0], [size * 0.7, size * 0.6, size * 0.65], 0.04), color: "#2a2730" }];
  for (let i = 0; i < 9; i++) {
    const a = rand() * Math.PI * 2;
    const y = rand() * 2 - 1;
    const r = Math.sqrt(1 - y * y);
    const [nx, ny, nz] = [Math.cos(a) * r, y, Math.sin(a) * r];
    const depth = size * (0.62 + rand() * 0.2);
    lumps.push({ d: (px, py, pz) => depth - (px * nx + py * ny + pz * nz), color: i % 3 ? "#1b1922" : "#474350", melt: 0.02, cut: true });
  }
  const s = size * 1.1;
  return sculpt(lumps, { min: [-s, -s, -s], max: [s, s, s], cell: size / 9, crease: 0.3 });
}

function star3d() {
  const lumps: Lump[] = [{ d: ball([0, 0, 0], [0.5, 0.5, 0.3]), color: "#fff" }];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 2;
    lumps.push({ d: stick([0, 0, 0], [Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0], 0.32, 0.06), color: "#fff", melt: 0.12 });
  }
  return sculpt(lumps, { min: [-1.2, -1.2, -0.5], max: [1.2, 1.2, 0.5], cell: 0.13 });
}

function spiralTexture(studio: Studio) {
  return studio.paint(128, 128, (ctx) => {
    ctx.fillStyle = "#fffdf6";
    ctx.beginPath();
    ctx.arc(64, 64, 63, 0, Math.PI * 2);
    ctx.fill();
    ctx.translate(64, 64);
    ctx.lineWidth = 11;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#17121c";
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 5.2; a += 0.1) ctx.lineTo(Math.cos(a) * a * 3.4, Math.sin(a) * a * 3.4);
    ctx.stroke();
  });
}

/** A dome that sits just over the eyeball, mapped flat from the front. */
function spiralPatch() {
  const geometry = new SphereGeometry(0.276, 24, 12, 0, Math.PI * 2, 0, 1.2);
  geometry.rotateX(Math.PI / 2);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position!.count; i++)
    uv!.setXY(i, 0.5 + position!.getX(i) / 0.53, 0.5 + position!.getY(i) / 0.53);
  return geometry;
}
