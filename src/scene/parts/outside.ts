import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MirroredRepeatWrapping,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  type PerspectiveCamera,
} from "three";
import { box, freeGeometry, Glue, solid, transform } from "../kit/build";
import { Bulbs, type Bulb } from "../kit/bulbs";
import { fillSoft, type Studio } from "../kit/materials";
import { clamp, mix, seeded, smooth } from "../kit/motion";
import { ball, block, drum, ring, sculpt, stick, type Lump } from "../kit/sculpt";
import { GROUND, type Layout, type Stage } from "../stage";
import type { Part } from "../world";

const SNOW = "#e9f1ff";

/** Rolling snow: flat around the machine, hills behind. */
const height = (x: number, z: number) => {
  const away = smooth(-9, -46, z);
  const side = smooth(9, 26, Math.abs(x)) * smooth(6, -10, z);
  return (
    GROUND +
    away * (3.2 + 2.6 * Math.sin(x * 0.085 + 1.2) + 1.6 * Math.sin(x * 0.19 + z * 0.1)) +
    side * (0.7 + 0.5 * Math.sin(x * 0.4 + z * 0.3)) +
    0.09 * Math.sin(x * 0.9 + z * 0.7) * Math.cos(z * 0.6)
  );
};

export class Outside implements Part {
  readonly root = new Group();
  private sky = new Group();
  private moon = new Group();
  private guest: Group;
  private lights: Bulbs;
  private flakes: Points;
  private lantern: MeshBasicMaterial;

  constructor(studio: Studio, fine: boolean) {
    const lod = fine ? 1 : 1.5;
    const rand = seeded(1225);

    const sky = studio.paint(2800, 1280, (ctx) => {
      ctx.scale(2, 2);
      const g = ctx.createLinearGradient(0, 0, 0, 640);
      g.addColorStop(0, "#060d2b");
      g.addColorStop(0.42, "#122463");
      g.addColorStop(0.7, "#2c4a9a");
      g.addColorStop(0.86, "#6f7fc4");
      g.addColorStop(1, "#a78fc4");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 1400, 640);
      ctx.globalCompositeOperation = "lighter";
      // Northern lights.
      ["rgba(40,190,150,0.2)", "rgba(60,130,210,0.2)", "rgba(110,80,210,0.16)"].forEach((color, i) =>
        fillSoft(ctx, color, 28, () => {
          const base = 170 + i * 46;
          ctx.moveTo(-40, base + 60);
          for (let x = -40; x <= 1440; x += 24) ctx.lineTo(x, base + Math.sin(x * 0.008 + i * 1.3) * 52);
          for (let x = 1440; x >= -40; x -= 24) ctx.lineTo(x, base + 74 + Math.sin(x * 0.008 + i * 1.3) * 64);
        }),
      );
      for (let i = 0; i < 460; i++) {
        const y = rand() ** 1.5 * 520;
        const r = rand() ** 3 * 1.5 + 0.35;
        ctx.fillStyle = `rgba(225,235,255,${0.25 + rand() * 0.65})`;
        ctx.beginPath();
        ctx.arc(rand() * 1400, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    // Mirrored past its edges, so the sky never runs out in a very wide window.
    sky.wrapS = MirroredRepeatWrapping;
    const backdrop = new PlaneGeometry(409 * 2, 187);
    const { uv } = backdrop.attributes;
    for (let i = 0; i < uv!.count; i++) uv!.setX(i, uv!.getX(i) * 2 - 0.5);
    const dome = new Mesh(backdrop, studio.own(new MeshBasicMaterial({ map: sky, fog: false, depthWrite: false })));
    // Square to the camera, which stands to the left.
    dome.position.set(40, 26, -96);
    dome.rotation.y = -0.235;
    dome.renderOrder = -10;
    this.sky.add(dome);
    this.root.add(this.sky);

    const moonFace = studio.paint(256, 256, (ctx) => {
      const g = ctx.createRadialGradient(108, 100, 10, 128, 128, 126);
      g.addColorStop(0, "#fffdf0");
      g.addColorStop(1, "#cfdcff");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(128, 128, 126, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(150,170,220,0.35)";
      for (const [x, y, r] of [[90, 90, 24], [160, 70, 14], [170, 150, 30], [100, 170, 18], [60, 140, 11], [138, 120, 9]] as const) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    const moonPaint = studio.own(new MeshBasicMaterial({ map: moonFace, fog: false, transparent: true }));
    moonPaint.color.multiplyScalar(1.5);
    const moon = new Mesh(new CircleGeometry(6, 48), moonPaint);
    const moonHalo = new Mesh(new PlaneGeometry(46, 46), studio.light(studio.textures.radial, "#7fa2ff", 0.42));
    moonHalo.position.z = -1;
    this.moon.add(moonHalo, moon);
    this.sky.add(this.moon);

    const land = new PlaneGeometry(190, 112, 110, 70);
    land.rotateX(-Math.PI / 2);
    const at = land.attributes.position!;
    for (let i = 0; i < at.count; i++) {
      // Stretch only the distant snow so the orbit never exposes the edge.
      const row = at.getZ(i) - 36;
      const z = row + Math.max(0, row - 12) ** 2 * 1.8 + Math.min(0, row + 76) * 2;
      const x = at.getX(i);
      at.setX(i, x + Math.sign(x) * Math.max(0, Math.abs(x) - 70) * 2);
      at.setZ(i, z);
      at.setY(i, height(at.getX(i), z));
    }
    land.computeVertexNormals();
    land.deleteAttribute("uv");
    const snow = studio.make({ color: "#8096d2", rough: 0.9, painted: false, cold: true, grain: 3, depth: 0.05 });
    this.root.add(solid(land, snow, "none"));

    // Window light spilling over the snow.
    const spill = (x: number, z: number, w: number, d: number, color: string, power: number) => {
      const mesh = new Mesh(new PlaneGeometry(w, d), studio.light(studio.textures.radial, color, power));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, GROUND + 0.14, z);
      mesh.renderOrder = 1;
      this.root.add(mesh);
    };
    spill(0.4, 8.6, 27, 15, "#ff8a35", 0.42);
    spill(-2.6, 7.8, 6, 6, "#ff9a4a", 0.5);
    spill(-10.3, 0.8, 9, 9, "#ffa24c", 0.4);

    // Snow banked against the machine hides the join, with a clear step below the prize door.
    const drift: Lump[] = [];
    const bank = (path: readonly (readonly [number, number])[], lift: number) => {
      for (let i = 1; i < path.length; i++) {
        const [ax, az] = path[i - 1]!;
        const [bx, bz] = path[i]!;
        const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 1.1);
        for (let k = 0; k < steps; k++) {
          const from = k / steps;
          const to = (k + 1) / steps;
          drift.push({
            d: stick([mix(ax, bx, from), GROUND - 0.05, mix(az, bz, from)], [mix(ax, bx, to), GROUND - 0.05, mix(az, bz, to)], lift + rand() * 0.22, lift + rand() * 0.18),
            color: SNOW, melt: 0.3,
          });
        }
      }
    };
    bank([[-6.75, -4.6], [-6.8, 4.95], [-4.75, 5.1]], 0.3);
    bank([[-4.6, 5.15], [-0.85, 5.3]], 0.1);
    bank([[-0.8, 5.2], [-0.72, 7.05], [6.6, 7.1], [6.7, 5], [6.8, -4.4]], 0.28);
    this.root.add(solid(sculpt(drift, { min: [-7.8, GROUND - 0.4, -5.4], max: [7.8, GROUND + 0.7, 7.9], cell: 0.17 * lod, crease: 0.2 }), studio.snow, "none"));
    this.root.add(this.footprints(studio), this.canes(studio));

    this.root.add(this.forest(studio, rand, lod));
    this.root.add(this.village(studio));
    const { mesh, glow } = this.lampPost(studio, lod);
    this.lantern = glow;
    this.guest = this.snowman(studio, lod);
    this.root.add(mesh, this.guest);

    // Two dressed trees frame the machine.
    const bulbs: Bulb[] = [];
    const palette = ["#ff5148", "#ffc34d", "#57d98a", "#6fb7ff", "#ff8fd0"];
    for (const [tx, tz, s] of [[-14.6, -6, 2.3], [14.9, -7.5, 2.55]] as const)
      for (let i = 0; i < 34; i++) {
        const t = i / 34;
        const a = i * 0.93;
        const r = (1.5 * (1 - t) + 0.1) * s;
        bulbs.push({
          x: tx + Math.cos(a) * r, y: height(tx, tz) + (0.75 + t * 3.0) * s, z: tz + Math.abs(Math.sin(a)) * r + 0.1,
          color: palette[i % 5]!, size: 0.13,
        });
      }
    this.lights = new Bulbs(studio, bulbs, 0.45);
    this.root.add(this.lights.root);
    this.flakes = snowfall(fine ? 1100 : 380, rand);
    this.root.add(this.flakes);
  }

  /** Someone came for one go, and has been here a while. */
  private footprints(studio: Studio) {
    const steps: [number, number, number][] = [];
    for (let i = 0; i < 15; i++) {
      const t = i / 14;
      const x = mix(-13.5, 0.6, t ** 0.8) + (i % 2 ? 0.26 : -0.26);
      const z = mix(15.5, 8.6, t) + Math.sin(t * 5) * 0.9;
      steps.push([x, z, -0.9 + t * 1.1]);
    }
    steps.push([1.1, 8.3, 0.1], [1.75, 8.35, -0.15]);
    const mesh = new InstancedMesh(new PlaneGeometry(0.62, 1.02).rotateX(-Math.PI / 2), studio.haze(studio.textures.puff, "#26356f", 0.62), steps.length);
    steps.forEach(([x, z, turn], i) => mesh.setMatrixAt(i, transform({ p: [x, height(x, z) + 0.05, z], r: [0, turn, 0] }, new Matrix4())));
    mesh.renderOrder = 1;
    return mesh;
  }

  /** Candy canes mark the way. */
  private canes(studio: Studio) {
    const glue = new Glue();
    for (const [x, z, lean, s] of [[-8.7, 7.6, 0.1, 1.15], [-11.6, 11, -0.12, 1.3], [9.2, 7.2, -0.12, 1.1], [11.8, 10.4, 0.1, 1.25]] as const) {
      const y = height(x, z);
      const put = (px: number, py: number, turn: number, red: boolean) =>
        glue.add(new CylinderGeometry(0.17, 0.17, 0.25, 12), red ? "#d01c2f" : "#fff4e6", {
          p: [x + (px * Math.cos(lean) - py * Math.sin(lean)) * s, y + (py * Math.cos(lean) + px * Math.sin(lean)) * s, z], r: [0, 0, lean + turn], s,
        });
      for (let i = 0; i < 10; i++) put(0, i * 0.24, 0, i % 2 === 0);
      for (let i = 0; i < 8; i++) {
        const a = Math.PI - (i / 7) * Math.PI;
        put(0.42 + Math.cos(a) * 0.42, 2.34 + Math.sin(a) * 0.42, a - Math.PI, i % 2 === 0);
      }
      glue.add(new SphereGeometry(0.3, 12, 8), SNOW, { p: [x + 0.1, y + 0.02, z], s: [1.7, 0.6, 1.5] });
    }
    return glue.mesh(studio.coldClay, "none");
  }

  private forest(studio: Studio, rand: () => number, lod: number) {
    const lumps: Lump[] = [{ d: stick([0, 0, 0], [0, 0.6, 0], 0.24), color: "#5a3526" }];
    for (let tier = 0; tier < 4; tier++) {
      const y = 0.55 + tier * 0.78;
      const r = 1.5 - tier * 0.33;
      lumps.push({
        d: (px, py, pz) => {
          const a = Math.atan2(pz, px);
          const edge = r + 0.12 * Math.cos(a * 7 + tier * 1.3);
          const t = clamp((py - y) / 1.25);
          const q = Math.hypot(px, pz) - edge * (1 - t * 0.86);
          return Math.max(q * 0.72, y - 0.06 * Math.cos(a * 7 + tier * 1.3) - py, py - y - 1.25);
        },
        color: tier % 2 ? "#17594f" : "#134d49",
        melt: 0.05,
      });
      lumps.push({
        d: (px, py, pz) => {
          const a = Math.atan2(pz, px);
          const t = clamp((py - y) / 1.25);
          const edge = (r + 0.12 * Math.cos(a * 7 + tier * 1.3)) * (1 - t * 0.86);
          const low = y + 0.32 + 0.16 * Math.cos(a * 5 + tier * 2);
          return Math.max((Math.hypot(px, pz) - edge - 0.07) * 0.72, low - py, py - y - 1.3);
        },
        color: SNOW,
        melt: 0.08,
      });
    }
    const pine = sculpt(lumps, { min: [-1.8, -0.2, -1.8], max: [1.8, 4.4, 1.8], cell: 0.11 * lod, crease: 0.35 });
    const spots: [number, number, number][] = [[-14.6, -6, 2.3], [14.9, -7.5, 2.55], [-19.5, -11, 2.1], [20.5, -12, 2.2], [21.5, -2.5, 1.7], [26, -7, 2.3], [30.5, -14, 2.5], [-24, -4, 1.9], [35, -22, 2.4], [41, -27, 2.7], [46, -17, 2.2], [30, -28, 2.1]];
    for (let i = 0; i < 34; i++) {
      const z = -14 - rand() * 42;
      const side = i % 2 ? 1 : -1;
      const x = side * (6 + rand() * 40);
      spots.push([x, z, 1.3 + rand() * 1.5]);
    }
    const mesh = new InstancedMesh(pine, studio.coldClay, spots.length);
    spots.forEach(([x, z, s], i) =>
      mesh.setMatrixAt(i, transform({ p: [x, height(x, z) - 0.1, z], r: [0, i * 1.7, 0], s: [s, s * (0.92 + (i % 5) * 0.05), s] }, new Matrix4())),
    );
    mesh.computeBoundingSphere();
    return mesh;
  }

  private village(studio: Studio) {
    const walls = new Glue();
    const lit = new Glue();
    const house = (x: number, z: number, s: number, turn: number, color: string) => {
      const y = height(x, z) - 0.15;
      const place = (px: number, py: number, pz: number, r: [number, number, number] = [0, 0, 0]) => {
        const c = Math.cos(turn);
        const n = Math.sin(turn);
        return { p: [x + (px * c + pz * n) * s, y + py * s, z + (pz * c - px * n) * s] as const, r: [r[0], r[1] + turn, r[2]] as const, s };
      };
      walls.add(box(3, 2, 2.4, 0.12, 1), color, place(0, 1, 0));
      walls.add(new CylinderGeometry(1.75, 1.75, 2.42, 3, 1).rotateX(Math.PI / 2).rotateZ(Math.PI / 2 - Math.PI / 6 + Math.PI / 6).scale(1, 0.72, 1), color, place(0, 2.3, 0));
      for (const side of [-1, 1]) walls.add(box(2.5, 0.34, 2.9, 0.15, 2), SNOW, place(side * 0.88, 2.85, 0, [0, 0, -side * 0.72]));
      walls.add(box(0.5, 1.2, 0.5, 0.08, 1), "#7a4a45", place(0.9, 3.5, -0.4));
      walls.add(box(0.62, 0.24, 0.62, 0.1, 1), SNOW, place(0.9, 4.15, -0.4));
      for (const wx of [-0.85, 0.85]) lit.add(box(0.6, 0.68, 0.08, 0.08, 1), "#ffc56b", place(wx, 1.15, 1.22));
      lit.add(new CircleGeometry(0.28, 16), "#ffc56b", place(0, 2.5, 1.3));
      walls.add(box(0.66, 1.15, 0.12, 0.08, 1), "#8c2a30", place(0, 0.6, 1.22));
    };
    house(-20, -31, 1.5, 0.35, "#5b4a86");
    house(-31, -40, 1.8, 0.5, "#4a5a94");
    house(18.5, -30, 1.45, -0.35, "#53508f");
    house(29, -37, 1.75, -0.45, "#5b4a86");
    const windows = new Mesh(lit.geometry(), studio.own(new MeshBasicMaterial({ vertexColors: true })));
    (windows.material as MeshBasicMaterial).color.multiplyScalar(1.5);
    const group = new Group();
    group.add(walls.mesh(studio.coldClay, "none"), windows);
    return group;
  }

  /** Santa's trousers are hung out to dry, which explains the boxers. */
  private lampPost(studio: Studio, lod: number) {
    const x = -10.6;
    const z = 0.6;
    const mesh = new Group();
    const iron = new Glue()
      .add(new CylinderGeometry(0.34, 0.46, 0.5, 16), "#2a3566", { p: [0, 0.2, 0] })
      .add(new CylinderGeometry(0.12, 0.18, 7.2, 12), "#2a3566", { p: [0, 3.8, 0] })
      .add(new TorusGeometry(0.2, 0.07, 8, 18), "#2a3566", { p: [0, 5.6, 0], r: [Math.PI / 2, 0, 0] })
      .add(new CylinderGeometry(0.06, 0.06, 2.6, 8), "#2a3566", { p: [-0.75, 5.2, 0.1], r: [0, 0, Math.PI / 2] })
      .add(new CylinderGeometry(0.42, 0.28, 0.16, 6), "#2a3566", { p: [0, 7.42, 0] })
      .add(new ConeGeometry(0.66, 0.5, 6), "#2a3566", { p: [0, 8.6, 0] })
      .add(new SphereGeometry(0.6, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), SNOW, { p: [0, 8.62, 0], s: [1.05, 0.62, 1.05] });
    for (let i = 0; i < 6; i++) iron.add(new CylinderGeometry(0.03, 0.03, 0.95, 6), "#2a3566", { p: [Math.cos((i * Math.PI) / 3) * 0.42, 7.92, Math.sin((i * Math.PI) / 3) * 0.42] });
    mesh.add(iron.mesh(studio.coldClay, "none"));
    const glow = studio.glowing("#ffc873", 2);
    const flame = new Mesh(new CylinderGeometry(0.36, 0.3, 0.86, 12), glow);
    flame.position.y = 7.92;
    const halo = new Mesh(new PlaneGeometry(6.5, 6.5), studio.light(studio.textures.radial, "#ffb050", 0.6));
    halo.position.set(0, 7.9, 0.5);
    mesh.add(flame, halo);
    const trousers = sculpt(
      [
        { d: block([0, 0, 0], [0.72, 0.28, 0.22], 0.14), color: "#c9182a" },
        { d: stick([-0.38, -0.1, 0], [-0.46, -1.7, 0.05], 0.36, 0.3), color: "#c9182a", melt: 0.12 },
        { d: stick([0.38, -0.1, 0], [0.5, -1.6, 0.12], 0.36, 0.3), color: "#c9182a", melt: 0.12 },
        { d: ring([-0.47, -1.82, 0.05], 0.27, 0.13), color: "#f6f4ff", melt: 0.03 },
        { d: ring([0.51, -1.72, 0.12], 0.27, 0.13), color: "#f6f4ff", melt: 0.03 },
        { d: block([0, 0.24, 0], [0.74, 0.09, 0.25], 0.06), color: "#2c2a3c", melt: 0.01 },
        { d: block([0, 0.24, 0.24], [0.15, 0.13, 0.06], 0.04), color: "#ffc24a", melt: 0.01 },
      ],
      { min: [-1.1, -2.3, -0.7], max: [1.1, 0.5, 0.7], cell: 0.075 * lod },
    );
    const washing = solid(trousers, studio.coldClay, "none");
    washing.position.set(-1.15, 4.72, 0.15);
    washing.rotation.set(0, 0.25, 0.04);
    const pegs = new Glue();
    for (const side of [-0.5, 0.5]) pegs.add(box(0.1, 0.34, 0.14, 0.03, 1), "#d9a05a", { p: [-1.15 + side, 5.12, 0.15] });
    mesh.add(washing, pegs.mesh(studio.coldClay, "none"));
    mesh.position.set(x, GROUND, z);
    return { mesh, glow };
  }

  /** He found a very nice coat. He is not giving it back. */
  private snowman(studio: Studio, lod: number) {
    const red = "#c9182a";
    const fur = "#f6f4ff";
    const lumps: Lump[] = [
      { d: ball([0, 1.05, 0], [1.4, 1.2, 1.3]), color: SNOW },
      { d: ball([0, 2.75, 0], [1.05, 0.98, 1.0]), color: red, melt: 0.05 },
      { d: drum([0, 2.05, 0], 1.28, 0.42, 0.1, 1.02), color: red, melt: 0.12 },
      { d: stick([-0.8, 3.05, 0.1], [-1.5, 2.3, 0.45], 0.32, 0.3), color: red, melt: 0.1 },
      { d: stick([0.8, 3.05, 0.1], [1.1, 2.2, 0.95], 0.32, 0.3), color: red, melt: 0.1 },
      { d: ball([-1.62, 2.12, 0.52], 0.27), color: "#1f8a56", melt: 0.02 },
      { d: ball([1.1, 2.05, 1.12], 0.27), color: "#1f8a56", melt: 0.02 },
      { d: ball([0, 4.2, 0], [0.82, 0.76, 0.78]), color: SNOW, melt: 0.02 },
    ];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      lumps.push({ d: ball([Math.sin(a) * 1.26, 1.62, Math.cos(a) * 1.22], 0.21), color: fur, melt: 0.06 });
      if (i % 2) lumps.push({ d: ball([Math.sin(a) * 0.74, 3.56, Math.cos(a) * 0.72], 0.2), color: fur, melt: 0.06 });
    }
    for (let i = 0; i < 6; i++) lumps.push({ d: ball([0, 1.85 + i * 0.3, 1.12 - Math.abs(i - 2) * 0.03 - (i > 3 ? 0.16 * (i - 3) : 0)], 0.17), color: fur, melt: 0.05 });
    const body = solid(sculpt(lumps, { min: [-2.1, -0.2, -1.6], max: [1.7, 5.1, 1.65], cell: 0.1 * lod, crease: 0.4 }), studio.coldClay, "none");
    const bits = new Glue()
      .add(new TorusGeometry(1.08, 0.1, 8, 36), "#2c2a3c", { p: [0, 2.32, 0], r: [Math.PI / 2, 0, 0], s: [1, 0.98, 1.4] })
      .add(box(0.42, 0.36, 0.1, 0.05, 1), "#ffc24a", { p: [0, 2.32, 1.12] })
      .add(new ConeGeometry(0.15, 0.85, 12), "#ff8a2e", { p: [0.06, 4.2, 1.08], r: [1.62, 0, -0.1] })
      .add(new SphereGeometry(0.1, 12, 8), "#1b1922", { p: [-0.26, 4.42, 0.68] })
      .add(new SphereGeometry(0.1, 12, 8), "#1b1922", { p: [0.28, 4.42, 0.68] })
      .add(box(0.3, 0.07, 0.08, 0.03, 1), "#4a3322", { p: [-0.27, 4.62, 0.69], r: [0, 0, 0.12] })
      .add(box(0.3, 0.07, 0.08, 0.03, 1), "#4a3322", { p: [0.29, 4.7, 0.67], r: [0, 0, 0.35] })
      .add(new CylinderGeometry(0.62, 0.62, 0.1, 24), "#262a4a", { p: [0.05, 4.86, -0.05], r: [0, 0, -0.12] })
      .add(new CylinderGeometry(0.44, 0.4, 0.72, 24), "#262a4a", { p: [0.09, 5.2, -0.05], r: [0, 0, -0.12] })
      .add(new CylinderGeometry(0.425, 0.42, 0.16, 24), "#c9182a", { p: [0.06, 4.98, -0.05], r: [0, 0, -0.12] })
      .add(new SphereGeometry(0.42, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), SNOW, { p: [0.13, 5.54, -0.05], r: [0, 0, -0.12], s: [1.02, 0.35, 1.02] });
    // A lopsided smirk, in coal.
    for (let i = 0; i < 6; i++) {
      const u = i / 5;
      const a = -0.55 + u * 1.15;
      bits.add(new SphereGeometry(0.052, 8, 6), "#1b1922", { p: [Math.sin(a) * 0.62, 3.88 + u * u * 0.24, Math.cos(a) * 0.79] });
    }
    const mesh = new Group();
    mesh.add(body, bits.mesh(studio.coldClay, "none"));
    mesh.rotation.y = -0.38;
    return mesh;
  }

  /** Keeps the moon in whatever sky the machine leaves free. */
  arrange({ tall }: Layout) {
    this.moon.position.set(mix(-31, 20, tall), mix(15.5, 30, tall), -92);
    this.moon.scale.setScalar(mix(1, 0.8, tall));
    // On phones the snowman comes round to the front, or nobody would see the coat.
    this.guest.position.set(tall > 0.5 ? -5.3 : 10.9, GROUND - 0.1, tall > 0.5 ? 7.4 : 0.6);
    this.guest.rotation.y = tall > 0.5 ? 0.35 : -0.38;
    this.guest.scale.setScalar(tall > 0.5 ? 0.62 : 1.04);
  }

  update(stage: Stage, camera: PerspectiveCamera) {
    const { time } = stage;
    this.sky.rotation.y = Math.atan2(camera.position.x, camera.position.z) + 0.235;
    this.lights.light((i) => 0.45 + 0.55 * Math.max(0, Math.sin(time * 1.6 + (i % 5) * 1.26)));
    this.lantern.color.set("#ffc873").multiplyScalar(1.9 + 0.12 * Math.sin(time * 9) + 0.08 * Math.sin(time * 23));
    const uniforms = (this.flakes.material as ShaderMaterial).uniforms;
    uniforms.time!.value = time;
    uniforms.lens!.value = 1 / Math.tan((camera.fov * Math.PI) / 360);
  }

  dispose() {
    (this.flakes.material as ShaderMaterial).dispose();
    freeGeometry(this.root);
  }
}

/** All the falling is done on the graphics card. No flake is ever born inside the cabinet. */
function snowfall(count: number, rand: () => number) {
  const geometry = new BufferGeometry();
  const position = new Float32Array(count * 3);
  const kind = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const pick = rand();
    let x: number;
    let z: number;
    if (pick < 0.62) {
      z = -7 - rand() * 46;
      x = (rand() - 0.5) * (34 - z * 1.5);
    } else if (pick < 0.93) {
      z = -5 + rand() * 9;
      x = (rand() < 0.5 ? -1 : 1) * (9.6 + rand() * 12);
    } else {
      z = 8.5 + rand() * 6;
      x = (rand() - 0.5) * 30;
    }
    position.set([x, rand() * 40, z], i * 3);
    kind.set([0.5 + rand() * 0.8, rand() * 6.28, 0.05 + rand() ** 2 * 0.1], i * 3);
  }
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("kind", new BufferAttribute(kind, 3));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { time: { value: 0 }, lens: { value: 4 }, rows: { value: 900 } },
    vertexShader: /* glsl */ `
      uniform float time;
      uniform float lens;
      uniform float rows;
      attribute vec3 kind;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        p.y = mod(p.y - time * kind.x * 1.5, 40.0) - 3.0;
        p.x += sin(time * 0.6 * kind.x + kind.y) * 0.7;
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = max(1.5, 2.0 * kind.z * lens * rows * 0.5 / -view.z);
        vAlpha = smoothstep(-3.0, -1.0, p.y) * (position.z > 5.0 ? 0.4 : 0.85);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vec3(0.72, 0.82, 1.0), (1.0 - smoothstep(0.45, 1.0, d)) * vAlpha);
        #include <colorspace_fragment>
      }
    `,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.onBeforeRender = (renderer) => {
    material.uniforms.rows!.value = renderer.domElement.height;
  };
  points.renderOrder = 4;
  return points;
}
