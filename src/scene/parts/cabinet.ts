import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Path,
  PlaneGeometry,
  Shape,
  SphereGeometry,
  TorusGeometry,
  type BufferGeometry,
} from "three";
import { BED_Y } from "../../../shared/heap";
import { box, freeGeometry, Glue, group, solid } from "../kit/build";
import { Bulbs, type Bulb } from "../kit/bulbs";
import { advance, letterGeometry } from "../kit/letters";
import type { Studio } from "../kit/materials";
import { clamp, mix, seeded } from "../kit/motion";
import { ball, block, sculpt, stick, type Lump } from "../kit/sculpt";
import { fillet, slab } from "../kit/slab";
import { GROUND, GUARD, INNER_X, INNER_Z, PIT, type Layout, type Stage } from "../stage";
import type { Part } from "../world";

const RED = "#a60e22";
const SILVER = "#dfe5ef";
const GOLD = "#ffc24a";
const CREAM = "#fff0d2";
const SNOW = "#eef4ff";
const POST = 0.72;
const POST_X = INNER_X + POST / 2;
const POST_Z = INNER_Z + POST / 2;
const WIDE = 2 * (INNER_X + POST) + 0.5;
const DEEP = 2 * (INNER_Z + POST) + 0.5;
const FRONT = DEEP / 2;
/** The sloped console: how far it leans back, and where the middle of its top is. */
const SLOPE = 0.62;
const CONSOLE = { x0: -0.62, x1: 6.45, y: -1.62, z: 6.02 };
const DOOR = { x: (PIT.x0 + PIT.x1) / 2, y: -2.24, w: 2.95, h: 2.1, z: 4.95 };

/** The outline of a rounded rectangle, with an optional rounded hole. */
function frame(w: number, h: number, r: number, hole?: readonly [number, number, number]) {
  const trace = (path: Path, hw: number, hh: number, c: number) => {
    path.moveTo(-hw + c, -hh);
    path.lineTo(hw - c, -hh).quadraticCurveTo(hw, -hh, hw, -hh + c);
    path.lineTo(hw, hh - c).quadraticCurveTo(hw, hh, hw - c, hh);
    path.lineTo(-hw + c, hh).quadraticCurveTo(-hw, hh, -hw, hh - c);
    path.lineTo(-hw, -hh + c).quadraticCurveTo(-hw, -hh, -hw + c, -hh);
  };
  const shape = new Shape();
  trace(shape, w / 2, h / 2, r);
  if (hole) {
    const inner = new Path();
    trace(inner, hole[0] / 2, hole[1] / 2, hole[2]);
    shape.holes.push(inner);
  }
  return shape;
}
const press = (shape: Shape, depth: number, bevel: number, segments = 4) =>
  new ExtrudeGeometry(shape, { depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: segments, curveSegments: 6 });

/** A real claw machine, dressed for Christmas. */
export class Cabinet implements Part {
  readonly root = new Group();
  private top = new Group();
  /** Stretched to the height of the glass. */
  private tall = new Group();
  private sign: Bulbs;
  private trim: Bulbs;
  private fairy: Bulbs;
  private meter: Bulbs;
  private letterFace: MeshBasicMaterial;
  private strip: MeshBasicMaterial;
  private glow: MeshBasicMaterial;
  private flap: Group;
  private sticks: Group[] = [];
  private fine: boolean;

  constructor(private studio: Studio, fine: boolean) {
    this.fine = fine;
    const lod = fine ? 1 : 1.5;
    const { plastic, silver, chrome } = studio;

    this.base();
    this.deck();
    this.flap = this.prizeDoor();
    this.console();

    // Corner posts: satin metal with a groove, bolted like the real thing.
    const post = slab(POST, POST, 0.16, [[0, 0], [0, 1]], { cap: false, color: SILVER, turns: 4 });
    const groove = box(0.1, 1, 0.03, 0.01, 1).translate(0, 0.5, 0);
    const posts = new Glue();
    for (const x of [-POST_X, POST_X])
      for (const z of [-POST_Z, POST_Z]) {
        posts.add(post, null, { p: [x, 0, z] });
        posts.add(groove, "#6d7690", { p: [x, 0, z + (z > 0 ? POST / 2 : -POST / 2)] });
      }
    this.tall.add(posts.mesh(silver, "none"));
    this.panes();
    this.root.add(this.tall);

    // The roof: one chunky bevelled lid.
    const lid = slab(WIDE, DEEP, 0.55, fillet([[1.1, 0.72], [0.02, 0.72], [0, 2.55], [0.95, 3.12], [2.4, 3.12]], 0.17, 5), { color: RED });
    this.top.add(solid(lid, plastic, "none"));
    const bands = new Glue()
      .add(slab(WIDE + 0.1, DEEP + 0.1, 0.6, fillet([[0.3, 0.62], [0, 0.62], [0, 0.8], [0.3, 0.8]], 0.06, 3), { cap: false }), SILVER)
      .add(slab(WIDE + 0.06, DEEP + 0.06, 0.58, fillet([[0.3, 2.46], [0, 2.46], [0, 2.58], [0.3, 2.62]], 0.05, 3), { cap: false }), SILVER);
    this.top.add(bands.mesh(chrome, "none"));
    // Bolts and stars on the side walls of the lid, for the three-quarter view.
    const badges = new Glue();
    for (const side of [-1, 1])
      for (const z of [-3.2, 0, 3.2])
        badges.add(starShape(0.5, 0.1), GOLD, { p: [side * (WIDE / 2 + 0.02), 1.62, z], r: [0, (side * Math.PI) / 2, 0] });
    this.top.add(badges.mesh(studio.gold, "none"));

    this.strip = studio.glowing("#ffd9a0", 2.4);
    const strips = new Glue();
    strips.add(box(INNER_X * 2 + 0.6, 0.07, 0.07, 0.02, 1), null, { p: [0, 0.57, INNER_Z + 0.4] });
    strips.add(box(INNER_X * 2 + 0.6, 0.07, 0.07, 0.02, 1), null, { p: [0, 0.57, -INNER_Z - 0.4] });
    for (const x of [-1, 1]) strips.add(box(0.07, 0.07, INNER_Z * 2 + 0.6, 0.02, 1), null, { p: [x * (INNER_X + 0.4), 0.57, 0] });
    this.top.add(new Mesh(strips.geometry(), this.strip));

    this.letterFace = studio.own(new MeshBasicMaterial({ color: "#fff" }));
    this.addLetters(FRONT + 0.02);

    // Chasing bulbs all round the front of the lid.
    const lamps: Bulb[] = [];
    const lamp = (x: number, y: number) => lamps.push({ x, y, z: FRONT + 0.07, color: "#ffd27a", size: 0.1 });
    const across = 27;
    for (let i = 0; i < across; i++) lamp(-6.45 + (12.9 * i) / (across - 1), 2.24);
    for (let i = 1; i < 3; i++) lamp(6.45, 2.24 - i * 0.42);
    for (let i = 0; i < across; i++) lamp(6.45 - (12.9 * i) / (across - 1), 1.0);
    for (let i = 2; i > 0; i--) lamp(-6.45, 2.24 - i * 0.42);
    this.sign = new Bulbs(studio, lamps, 0.4);
    this.top.add(this.sign.root);

    this.fairy = this.fairyLights();
    this.top.add(this.fairy.root, this.roofSnow(lod));
    this.root.add(this.top);

    // A string of lamps set into the red belt, on the two sides that show.
    const edge: Bulb[] = [];
    const colors = ["#ffd27a", "#ff5a48", "#ffd27a", "#58dd8f"];
    for (let i = 0; i < 26; i++) edge.push({ x: -6.5 + (13 * i) / 25, y: -0.3, z: FRONT + 0.17, color: colors[i % 4]!, size: 0.085 });
    for (let i = 1; i < 18; i++) edge.push({ x: -WIDE / 2 - 0.17, y: -0.3, z: FRONT - i * 0.56, color: colors[(26 - i) % 4]!, size: 0.085 });
    this.trim = new Bulbs(studio, edge, 0.32);
    this.root.add(this.trim.root);

    // A row of lamps on the console that lights up with your voice.
    const bars: Bulb[] = [];
    for (let i = 0; i < 12; i++) bars.push({ x: 1.95 + i * 0.36, y: -3.2, z: 7.06, color: i < 6 ? "#4fe58c" : i < 9 ? "#ffc845" : "#ff4a3a", size: 0.115 });
    this.meter = new Bulbs(studio, bars, 0.3);
    this.glow = studio.glowing("#ffb347", 1);
    this.root.add(this.meter.root);
    this.grille();
  }

  /** Silver body, in panels like the real one, with a red belt round the top. */
  private base() {
    const { plastic, silver } = this.studio;
    const y0 = GROUND + 0.12;
    const body = new Glue()
      .add(slab(WIDE - 0.4, 5.8, 0.4, fillet([[0.3, y0], [0, y0], [0, y0 + 0.7], [0.12, y0 + 0.78], [0.3, -0.5]], 0.08, 3)), SILVER, { p: [0, 0, -1.95] })
      .add(box(2.35, -0.5 - y0, 3.7, 0.2), SILVER, { p: [-5.5, (y0 - 0.5) / 2, 3.05] })
      .add(box(1.05, -0.5 - y0, 3.7, 0.2), SILVER, { p: [-0.42, (y0 - 0.5) / 2, 3.05] })
      .add(box(7.0, -0.5 - y0, 3.6, 0.2), SILVER, { p: [3.1, (y0 - 0.5) / 2, 3.0] })
      .add(box(3.9, 0.72, 0.7, 0.12), SILVER, { p: [DOOR.x, -0.82, 4.55] })
      .add(box(3.9, 0.62, 0.7, 0.12), SILVER, { p: [DOOR.x, y0 + 0.27, 4.55] });
    this.root.add(body.mesh(silver, "none"));

    const belt = slab(WIDE + 0.2, DEEP + 0.2, 0.62, fillet([[0.6, -0.62], [0, -0.62], [0, 0], [0.12, BED_Y], [0.72, BED_Y]], 0.13, 5), { cap: false, color: RED });
    this.root.add(solid(belt, plastic, "none"));
    const feet = new Glue();
    for (const x of [-5.6, 5.6]) for (const z of [-4, 4.2]) feet.add(new CylinderGeometry(0.5, 0.6, 0.5, 20), "#20202c", { p: [x, GROUND + 0.05, z] });
    // A wreath by the prize door, because it is Christmas.
    const wreath: Lump[] = [];
    const rand = seeded(8);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      const r = 0.52 + (i % 2 ? 0.07 : -0.05);
      wreath.push({ d: ball([Math.cos(a) * r, Math.sin(a) * r, rand() * 0.08], [0.19, 0.12, 0.14], a + 0.7), color: i % 3 ? "#1f7a44" : "#2f9a58", melt: 0.02 });
    }
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      wreath.push({ d: ball([Math.cos(a) * 0.53, Math.sin(a) * 0.53, 0.16], 0.075), color: "#ff3f3f", melt: 0.005 });
    }
    for (const s of [-1, 1]) wreath.push({ d: ball([s * 0.19, -0.52, 0.2], [0.2, 0.13, 0.09], s * 0.4), color: "#ffcf57", melt: 0.02 });
    const ring = solid(sculpt(wreath, { min: [-0.85, -0.85, -0.2], max: [0.85, 0.85, 0.4], cell: this.fine ? 0.045 : 0.07 }), this.studio.coldClay, "none");
    ring.position.set(-5.62, -2.05, 4.95);
    this.root.add(feet.mesh(this.studio.coldClay, "none"), ring);
  }

  /** The steel tray, the prize shaft and its open chimney. */
  private deck() {
    const { studio } = this;
    const metal = studio.make({ rough: 0.3, metal: 0.75, depth: 0, env: 0.9 });
    const x0 = -INNER_X - 0.1;
    const z1 = INNER_Z + 0.2;
    const plate = new Shape();
    // Drawn in x and -z, then laid flat.
    plate.moveTo(x0, -GUARD.z).lineTo(GUARD.x, -GUARD.z).lineTo(GUARD.x, -z1).lineTo(x0, -z1).closePath();
    const hole = new Path();
    hole.moveTo(PIT.x0, -PIT.z0).lineTo(PIT.x1, -PIT.z0).lineTo(PIT.x1, -PIT.z1).lineTo(PIT.x0, -PIT.z1).closePath();
    plate.holes.push(hole);
    const tray = new Glue().add(new ExtrudeGeometry(plate, { depth: 0.08, bevelEnabled: false }).rotateX(-Math.PI / 2), "#c9d1de", { p: [0, 0.02, 0] });
    const lip = 0.09;
    const [cx, cz] = [(PIT.x0 + PIT.x1) / 2, (PIT.z0 + PIT.z1) / 2];
    const [w, d] = [PIT.x1 - PIT.x0, PIT.z1 - PIT.z0];
    for (const s of [-1, 1])
      tray
        .add(box(lip * 2, 0.2, d + lip * 4, 0.07), "#eef2f8", { p: [cx + s * (w / 2 + lip), 0.1, cz] })
        .add(box(w + lip * 2, 0.2, lip * 2, 0.07), "#eef2f8", { p: [cx, 0.1, cz + s * (d / 2 + lip)] });
    this.root.add(tray.mesh(metal, "receive"));

    // Inside of the shaft, open at the front where the prize door is. Its light comes from below.
    const shaft = new Glue();
    const h = 0.02 - GROUND;
    shaft.add(new PlaneGeometry(d + 1, h, 1, 16), "#fff", { p: [PIT.x0, GROUND + h / 2, cz + 0.5], r: [0, Math.PI / 2, 0] });
    shaft.add(new PlaneGeometry(d + 1, h, 1, 16), "#fff", { p: [PIT.x1, GROUND + h / 2, cz + 0.5], r: [0, -Math.PI / 2, 0] });
    shaft.add(new PlaneGeometry(w, h, 1, 16), "#e8e8e8", { p: [cx, GROUND + h / 2, PIT.z0] });
    // The ramp the present slides down.
    shaft.add(new PlaneGeometry(w, 4.4, 1, 8), "#fff", { p: [cx, GROUND + 1.0, cz + 0.5], r: [-Math.PI / 2 + 0.24, 0, 0] });
    const well = shaft.geometry();
    const paint = well.attributes.color!;
    const height = well.attributes.position!;
    const deep = new Color();
    for (let i = 0; i < paint.count; i++) {
      const t = clamp((height.getY(i) - GROUND) / h);
      deep.set("#ff9a4c").lerp(DUSK, Math.min(1, t * 1.5)).lerp(STEEL, Math.max(0, t * 4 - 3) * 0.55).multiplyScalar(paint.getX(i));
      paint.setXYZ(i, deep.r, deep.g, deep.b);
    }
    const inner = new Mesh(well, studio.own(new MeshBasicMaterial({ vertexColors: true })));
    this.root.add(inner);
    // Stars stamped in the tray, all pointing the same way: in here!
    const hints = new Glue();
    for (const [x, z, s] of [[-5.15, 2.55, 0.5], [-5.1, 1.55, 0.3], [-5.1, 3.55, 0.3]] as const)
      hints.add(starShape(s, 0.05), "#fff", { p: [x, 0.13, z], r: [-Math.PI / 2, 0, 0.3] });
    this.root.add(hints.mesh(studio.gold, "receive"));

    this.chimney(cx, cz, w, d);
  }

  /** Staggered courses around the real opening. The raised crown sits on the
   * chute side of the guard, leaving the neighbouring balls room to roll. */
  private chimney(cx: number, cz: number, w: number, d: number) {
    const masonry = new Glue();
    const snow = new Glue();
    const rand = seeded(2412);
    const clay = ["#a82825", "#c03627", "#9a2027", "#b93223", "#d7472a"];
    const wall = 0.19;
    const rows = 6;
    const step = (GUARD.height - 0.1) / rows;
    const crown = GUARD.height;
    const width = w + 0.18;
    const depth = d + 0.18;
    // Soot-black firebox, open all the way down to the ramp. Keep it out of
    // the cabinet lights so the mouth reads clearly even under bloom.
    const lining = new Glue();
    const innerW = width - 2 * wall - 0.055, innerD = depth - 2 * wall - 0.055;
    const high = crown + 0.18;
    for (const side of [-1, 1]) {
      lining.add(new PlaneGeometry(innerW, high, 1, 10), "#fff", {
        p: [cx, high / 2, cz + side * innerD / 2], r: [0, side === 1 ? Math.PI : 0, 0],
      });
      lining.add(new PlaneGeometry(innerD, high, 1, 10), "#fff", {
        p: [cx + side * innerW / 2, high / 2, cz], r: [0, -side * Math.PI / 2, 0],
      });
    }
    const flue = lining.geometry();
    const tint = flue.getAttribute("color");
    const top = new Color("#562128"), deep = new Color("#09081a");
    const shade = new Color();
    for (let i = 0; i < tint.count; i++) {
      shade.copy(deep).lerp(top, (flue.getAttribute("position").getY(i) / high) ** 4);
      tint.setXYZ(i, shade.r, shade.g, shade.b);
    }
    this.root.add(new Mesh(flue, this.studio.own(new MeshBasicMaterial({ vertexColors: true }))));
    const ring = (extra: number, height: number, bevel: number) =>
      press(frame(width + extra, depth + extra, 0.12, [width - 2 * wall, depth - 2 * wall, 0.12]), height, bevel, 2)
        .rotateX(-Math.PI / 2);
    masonry.add(ring(-0.04, crown - 0.1, 0.01), "#e7c6a1", { p: [cx, 0.08, cz] });
    for (let row = 0; row < rows; row++) {
      const y = 0.1 + (row + 0.5) * step;
      for (const across of [true, false]) {
        const full = across === (row % 2 === 0);
        const length = (across ? width : depth) - (full ? 0 : 2 * wall);
        const count = full ? 4 : 3;
        const brick = box(length / count - 0.038, step - 0.037, wall, 0.04, 1);
        for (const side of [-1, 1]) {
          for (let i = 0; i < count; i++) {
            const along = length * ((i + 0.5) / count - 0.5);
            const out = side * ((across ? depth : width) - wall) / 2;
            masonry.add(brick, clay[Math.floor(rand() * clay.length)]!, {
              p: across ? [cx + along, y, cz + out] : [cx + out, y, cz + along],
              r: [0, across ? 0 : Math.PI / 2, 0],
            });
          }
        }
      }
    }
    // The coping is level with the middle of the upper balls next to it, so it barely overhangs.
    masonry.add(ring(-0.04, 0.17, 0.035), "#92212a", { p: [cx, crown, cz] });
    snow.add(ring(-0.04, 0.095, 0.07), SNOW, { p: [cx, crown + 0.23, cz] });
    const puff = new SphereGeometry(1, 12, 8);
    for (const across of [true, false]) {
      for (let i = 0; i < 9; i++) {
        const along = (i - 4) * 0.36;
        const drop = 0.09 + rand() ** 3 * 0.21;
        snow.add(puff, SNOW, {
          p: across ? [cx + along, crown + 0.24, cz + depth / 2] : [cx - width / 2, crown + 0.24, cz + along],
          s: across ? [0.24, drop, 0.115] : [0.115, drop, 0.24],
        });
      }
    }
    // A little sprig of holly pinned to the front of the coping.
    const x = cx - 0.64, z = cz + depth / 2 + 0.14;
    for (const side of [-1, 1]) {
      for (const up of [-1, 1]) {
        masonry.add(puff, up < 0 ? "#12603b" : "#178951", {
          p: [x + side * 0.27, crown + up * 0.11, z],
          r: [0, 0, side * up * 0.5], s: [0.32, 0.115, 0.085],
        });
      }
    }
    for (const offset of [-1, 0, 1])
      masonry.add(puff, "#ed2138", { p: [x + offset * 0.125, crown + (offset ? 0.065 : -0.085), z + 0.1], s: 0.125 });
    this.root.add(masonry.mesh(this.studio.clay), snow.mesh(this.studio.fluff));
  }

  /** The chunky red frame, and a flap that swings when something falls out. */
  private prizeDoor() {
    const { studio } = this;
    const ring = new Glue()
      .add(press(frame(DOOR.w + 0.75, DOOR.h + 0.72, 0.42, [DOOR.w + 0.12, DOOR.h + 0.12, 0.3]), 0.34, 0.13, 5), RED)
      .geometry();
    const door = solid(ring, studio.plastic, "none");
    door.position.set(DOOR.x, DOOR.y, DOOR.z - 0.12);
    this.root.add(door);

    const flap = new Group();
    const leaf = new Mesh(
      press(frame(DOOR.w - 0.02, DOOR.h - 0.02, 0.24), 0.03, 0.02, 2).translate(0, -DOOR.h / 2, 0),
      studio.own(new MeshBasicMaterial({ color: "#ff6a5a", transparent: true, opacity: 0.13, depthWrite: false })),
    );
    const shine = new Mesh(new PlaneGeometry(DOOR.w, DOOR.h).translate(0, -DOOR.h / 2, 0.07), studio.glass(null, 1.1));
    leaf.renderOrder = shine.renderOrder = 6;
    const push = new Glue().add(box(1.5, 0.34, 0.07, 0.1), "#fff");
    const plate = push.mesh(studio.gold, "none");
    plate.position.set(0, -DOOR.h * 0.72, 0.09);
    flap.add(leaf, shine, plate);
    flap.position.set(DOOR.x, DOOR.y + DOOR.h / 2, DOOR.z + 0.16);
    // Light at the bottom of the shaft, so the door always looks worth opening.
    const lure = new Mesh(new PlaneGeometry(3.3, 2.6), studio.light(studio.textures.radial, "#ff9a4a", 0.55));
    lure.position.set(DOOR.x, DOOR.y - 0.1, DOOR.z - 1.2);
    this.root.add(flap, lure);
    return flap;
  }

  /** Coin slot and three ball-top joysticks on a sloping red panel. */
  private console() {
    const { studio } = this;
    const { plastic, silver, chrome, gold } = studio;
    const width = CONSOLE.x1 - CONSOLE.x0;
    const middle = (CONSOLE.x0 + CONSOLE.x1) / 2;
    const side = new Shape();
    const y0 = GROUND + 0.1;
    side.moveTo(4.3, y0).lineTo(6.92, y0).lineTo(6.92, -2.42).lineTo(5.08, -1.0).lineTo(4.3, -1.0).closePath();
    // Pressed along x: the shape is drawn in z and y.
    const hull = press(side, width - 0.24, 0.12, 4).rotateY(-Math.PI / 2).translate(CONSOLE.x1 - 0.12, 0, 0);
    this.root.add(solid(new Glue().add(hull, SILVER).geometry(), silver, "none"));

    const panel = new Group();
    panel.position.set(middle, CONSOLE.y - 0.03, CONSOLE.z);
    panel.rotation.x = Math.PI / 2 - 0.0 - (Math.PI / 2 - SLOPE);
    const plate = new Glue().add(slab(width - 0.42, 2.06, 0.3, fillet([[0, -0.1], [0, 0.12], [0.07, 0.19], [0.4, 0.19]], 0.05, 3)), RED);
    // Raised coin mechanism.
    plate.add(slab(0.95, 1.62, 0.22, fillet([[0, 0.1], [0, 0.4], [0.12, 0.5], [0.4, 0.5]], 0.08, 4)), "#b40c1b", { p: [-2.7, 0, 0] });
    panel.add(plate.mesh(plastic, "none"));
    const metal = new Glue()
      .add(slab(0.34, 1.02, 0.12, fillet([[0, 0.46], [0, 0.55], [0.05, 0.59], [0.14, 0.59]], 0.03, 2)), SILVER, { p: [-2.7, 0, 0] });
    const dark = new Glue().add(box(0.09, 0.05, 0.66, 0.02, 1), "#08060a", { p: [-2.7, 0.585, 0] });

    const tops = ["#ffb92e", "#18a35c", "#e11d2e"];
    const arrows = new Glue();
    const arrow = (x: number, z: number, turn: number) => arrows.add(new CylinderGeometry(0.115, 0.115, 0.02, 3), CREAM, { p: [x, 0.2, z], r: [0, turn, 0], s: [1, 1, 1.25] });
    [-0.95, 0.85, 2.62].forEach((x, i) => {
      metal.add(new TorusGeometry(0.47, 0.07, 10, 36), SILVER, { p: [x, 0.22, -0.08], r: [Math.PI / 2, 0, 0] });
      dark.add(new CylinderGeometry(0.44, 0.47, 0.12, 28), "#15131c", { p: [x, 0.2, -0.08] });
      const stick = new Group();
      stick.position.set(x, 0.2, -0.08);
      const boot = new Glue()
        .add(new ConeGeometry(0.36, 0.34, 24, 3), "#1d1a26", { p: [0, 0.16, 0] })
        .add(new TorusGeometry(0.24, 0.045, 8, 24), "#2a2636", { p: [0, 0.13, 0], r: [Math.PI / 2, 0, 0] });
      const shaft = new Glue().add(new CylinderGeometry(0.075, 0.085, 0.8, 14), SILVER, { p: [0, 0.55, 0] });
      const knob = new Glue().add(new SphereGeometry(0.33, 28, 20), tops[i]!, { p: [0, 1.12, 0] });
      const cap = new Glue()
        .add(new CylinderGeometry(0.11, 0.13, 0.12, 14), "#fff", { p: [0, 1.45, 0] })
        .add(new TorusGeometry(0.06, 0.018, 6, 14), "#fff", { p: [0, 1.55, 0] });
      stick.add(boot.mesh(studio.coldClay, "none"), shaft.mesh(chrome, "none"), knob.mesh(plastic, "none"), cap.mesh(gold, "none"));
      this.sticks.push(stick);
      panel.add(stick);
      if (i === 0) {
        arrow(x, -0.78, Math.PI);
        arrow(x, 0.64, 0);
      } else if (i === 1) {
        arrow(x - 0.72, -0.08, -Math.PI / 2);
        arrow(x + 0.72, -0.08, Math.PI / 2);
      } else arrow(x, 0.64, 0);
    });
    panel.add(metal.mesh(chrome, "none"), dark.mesh(studio.coldClay, "none"), arrows.mesh(studio.coldClay, "none"));
    this.root.add(panel);
  }

  /** Where the machine listens. */
  private grille() {
    const x = 0.62;
    const y = -3.2;
    const rim = new Glue()
      .add(new TorusGeometry(0.56, 0.085, 12, 40), SILVER)
      .add(slab(4.6, 0.62, 0.3, fillet([[0, -0.02], [0, 0.03], [0.05, 0.06], [0.3, 0.06]], 0.02, 2)).rotateX(Math.PI / 2), "#141624", { p: [3.32, 0, -0.01] });
    for (let i = -2; i <= 2; i++) rim.add(box(1.0 * Math.sqrt(1 - (i * 0.19) ** 2 * 1.6), 0.06, 0.07, 0.025, 1), SILVER, { p: [0, i * 0.19, 0.02] });
    const mesh = rim.mesh(this.studio.chrome, "none");
    mesh.position.set(x, y, 7.05);
    const core = new Mesh(new CylinderGeometry(0.5, 0.5, 0.02, 32).rotateX(Math.PI / 2), this.glow);
    core.position.set(x, y, 7.045);
    this.root.add(mesh, core);
  }

  private panes() {
    const { studio } = this;
    const sheen = studio.paint(512, 512, (ctx) => {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, 512, 512);
      ctx.filter = "blur(2px)";
      const streak = (x: number, w: number, a: number) => {
        const g = ctx.createLinearGradient(0, 0, 0, 512);
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(0.7, `rgba(255,255,255,${a * 0.2})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x + 150, 0);
        ctx.lineTo(x + 150 + w, 0);
        ctx.lineTo(x + w, 512);
        ctx.lineTo(x, 512);
        ctx.fill();
      };
      streak(-70, 60, 0.8);
      streak(10, 16, 0.6);
      streak(300, 80, 0.35);
      streak(400, 12, 0.4);
    });
    // Frost creeping in from the corners, on the outside.
    const frost = studio.paint(1024, 768, (ctx) => {
      const rand = seeded(44);
      for (let i = 0; i < 2600; i++) {
        const corner = Math.floor(rand() * 4);
        const reach = rand() ** 2.2;
        const a = rand() * Math.PI * 0.5;
        const px = Math.cos(a) * reach * (corner < 2 ? 330 : 210);
        const py = Math.sin(a) * reach * (corner < 2 ? 190 : 130);
        const x = corner % 2 ? 1024 - px : px;
        const y = corner < 2 ? 768 - py : py;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rand() * 6.3);
        ctx.strokeStyle = `rgba(232,243,255,${0.34 * (1 - reach) ** 1.4})`;
        ctx.lineWidth = 0.8 + rand() * 1.6;
        const size = 5 + rand() * 17 * (1 - reach);
        for (let k = 0; k < 3; k++) {
          ctx.rotate(Math.PI / 3);
          ctx.beginPath();
          ctx.moveTo(-size, 0);
          ctx.lineTo(size, 0);
          ctx.stroke();
        }
        ctx.restore();
      }
    });
    const clear = studio.glass(sheen, 0.75);
    const front = new Mesh(new PlaneGeometry(INNER_X * 2, 1).translate(0, 0.5, 0), clear);
    front.position.z = INNER_Z + 0.42;
    front.renderOrder = 12;
    const rime = new Mesh(new PlaneGeometry(INNER_X * 2, 1).translate(0, 0.5, 0), studio.haze(frost, "#cfe2ff", 0.85));
    rime.position.z = INNER_Z + 0.44;
    rime.renderOrder = 13;
    // The back pane is drawn before anything inside, the front one after.
    const back = new Mesh(new PlaneGeometry(INNER_X * 2, 1).translate(0, 0.5, 0), studio.glass(sheen, 1.1, true));
    back.position.z = -INNER_Z - 0.3;
    back.renderOrder = 1;
    this.tall.add(front, rime, back);
    for (const x of [-1, 1]) {
      const pane = new Mesh(new PlaneGeometry(INNER_Z * 2, 1).translate(0, 0.5, 0), x < 0 ? clear : studio.glass(sheen, 1.3, true));
      pane.rotation.y = -Math.PI / 2;
      pane.position.x = x * (INNER_X + 0.38);
      pane.renderOrder = x < 0 ? 11 : 1;
      this.tall.add(pane);
    }
  }

  private addLetters(z: number) {
    const words = "SANTA CLAWS";
    const em = 1.72;
    const width = [...words].reduce((sum, letter) => sum + advance(letter) * em, 0);
    let x = -width / 2;
    const side = this.studio.make({ color: "#e8a02c", rough: 0.4, coat: 0.5, painted: false, cold: true, lamps: "front", depth: 0 });
    [...words].forEach((letter) => {
      const step = advance(letter) * em;
      if (letter !== " ") {
        const mesh = new Mesh(letterGeometry(letter, 0.1, 0.05, this.fine ? 7 : 4), [this.letterFace, side]);
        mesh.scale.setScalar(em);
        mesh.position.set(x + step / 2, 1.02, z);
        this.top.add(mesh);
      }
      x += step;
    });
  }

  private fairyLights() {
    const swags: Bulb[] = [];
    const wire = new Glue();
    const colors = ["#ffcc7b", "#fff2bc", "#ffa962", "#ffe6ac"];
    let n = 0;
    const string = (x0: number, z0: number, x1: number, z1: number, loops: number) => {
      const steps = loops * 8;
      let last: [number, number, number] | null = null;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const u = (t * loops) % 1;
        const point: [number, number, number] = [mix(x0, x1, t), 0.6 - 4 * u * (1 - u) * 0.44, mix(z0, z1, t)];
        if (last) {
          const [dx, dy, dz] = [point[0] - last[0], point[1] - last[1], point[2] - last[2]];
          const len = Math.hypot(dx, dy, dz);
          wire.add(box(len + 0.02, 0.03, 0.03, 0.01, 1), "#123324", {
            p: [(point[0] + last[0]) / 2, (point[1] + last[1]) / 2, (point[2] + last[2]) / 2],
            r: [0, Math.atan2(-dz, dx), Math.asin(dy / len)],
          });
        }
        if (i % 2 === 1) swags.push({ x: point[0], y: point[1] - 0.12, z: point[2], color: colors[n++ % 5]!, size: 0.095 });
        last = point;
      }
    };
    string(-6.85, FRONT + 0.06, 6.85, FRONT + 0.06, 6);
    string(-WIDE / 2 - 0.05, -FRONT + 0.3, -WIDE / 2 - 0.05, FRONT - 0.1, 4);
    this.top.add(wire.mesh(this.studio.coldClay, "none"));
    return new Bulbs(this.studio, swags, 0.5);
  }

  /** A thick white duvet on the lid, sagging over its edges, with a fringe of icicles. */
  private roofSnow(lod: number) {
    const rand = seeded(5);
    const w = WIDE / 2 - 0.75;
    const d = DEEP / 2 - 0.75;
    const lumps: Lump[] = [{ d: block([0, 3.28, 0], [w, 0.42, d], 0.36), color: SNOW }];
    const drip = (x: number, z: number, out: readonly [number, number]) => {
      const r = 0.34 + rand() * 0.24;
      const sag = rand() ** 1.6;
      lumps.push(
        { d: ball([x, 3.2, z], [r * 1.35, 0.42, r * 1.35]), color: SNOW, melt: 0.3 },
        { d: stick([x, 3.1, z], [x + out[0] * (0.42 + sag * 0.2), 2.78 - sag * 0.42, z + out[1] * (0.42 + sag * 0.2)], r * 0.8, r * 0.52), color: SNOW, melt: 0.28 },
      );
    };
    for (let i = 0; i < 15; i++) drip(-w + ((i + 0.2 + rand() * 0.6) * 2 * w) / 15, d, [0, 1]);
    for (let i = 0; i < 10; i++) {
      drip(-w, -d + ((i + 0.5) * 2 * d) / 10, [-1, 0]);
      if (i % 2) drip(w, -d + ((i + 0.5) * 2 * d) / 10, [1, 0]);
    }
    for (let i = 0; i < 9; i++) lumps.push({ d: ball([(rand() - 0.5) * 2 * w * 0.8, 3.52, (rand() - 0.5) * 2 * d * 0.7], [1.6, 0.26, 1.3]), color: SNOW, melt: 0.4 });
    const duvet = solid(
      sculpt(lumps, { min: [-7.3, 2.1, -5.7], max: [7.3, 4.1, 5.7], cell: 0.15 * lod, crease: 0.25 }),
      this.studio.make({ rough: 0.75, grain: 5, depth: 0.03, cold: true, lamps: "front", env: 1.8, glow: "#22346c" }),
      "none",
    );
    const ice = new Glue();
    for (let i = 0; i < 30; i++) {
      const x = -6.6 + (13.2 * (i + rand() * 0.7)) / 30;
      const long = 0.18 + rand() ** 2 * 0.62;
      ice.add(new ConeGeometry(0.05 + long * 0.06, long, 7).rotateX(Math.PI), "#d9ecff", { p: [x, 2.42 - long / 2 + 0.08, FRONT + 0.1] });
    }
    // Drifts on the console and the shoulders of the belt.
    const shelf: Lump[] = [
      { d: ball([6.75, 0.08, 4.95], [0.42, 0.2, 0.4]), color: SNOW },
      { d: ball([-6.75, 0.08, 4.9], [0.42, 0.22, 0.42]), color: SNOW },
      { d: ball([6.1, -1.0, 5.25], [0.5, 0.2, 0.4]), color: SNOW, melt: 0.1 },
      { d: ball([5.4, -0.98, 5.05], [0.62, 0.17, 0.3]), color: SNOW, melt: 0.2 },
    ];
    const drifts = solid(sculpt(shelf, { min: [-7.4, -1.5, 4.3], max: [7.4, 0.5, 6], cell: 0.09 * lod, crease: 0.2 }), this.studio.snow, "none");
    this.root.add(drifts);
    const icicles = new Mesh(ice.geometry(), this.studio.make({ rough: 0.12, coat: 0.6, cold: true, lamps: "front", depth: 0, env: 2.2, glow: "#27457e" }));
    return group(duvet, icicles);
  }

  arrange({ railY }: Layout) {
    this.top.position.y = railY;
    this.tall.scale.y = railY + 0.72;
  }

  update(stage: Stage) {
    const { time, phase } = stage;
    const party = phase === "unwrapping" && stage.toy.opened;
    const gloom = phase === "coal" && stage.since > 0.14 && stage.since < 1.5;
    const speed = party ? 16 : phase === "risking" || phase === "dropping" ? 12 : 5;
    const lamp = (i: number, every: number) => {
      const wave = (i - time * speed) / every;
      return Math.max(0, 1 - Math.abs((wave - Math.floor(wave)) * 2 - 1) * 1.5);
    };
    if (gloom) {
      const flicker = Math.sin(time * 31) + Math.sin(time * 47) > 0.9 ? 0.35 : 0.08;
      this.sign.light(() => flicker);
      this.trim.light(() => flicker);
    } else {
      this.sign.light((i) => 0.3 + 0.7 * lamp(i, party ? 2 : 4));
      this.trim.light((i) => 0.35 + 0.65 * lamp(i, party ? 2 : 4));
    }
    this.fairy.light((i) => 0.55 + 0.45 * Math.sin(time * 2.1 + i * 2.4));
    const hum = gloom ? 0.3 : 1.1 + (party ? 0.3 * Math.sin(time * 18) : 0.04 * Math.sin(time * 3));
    this.letterFace.color.set("#fff0cf").multiplyScalar(hum * 1.3);
    this.strip.color.set("#ffd9a0").multiplyScalar(gloom ? 0.4 : 2.2);

    const loud = clamp(Math.max(stage.level, stage.charge * 0.9, stage.blast * 0.9));
    this.glow.color.set("#ff9a3a").lerp(HOT, loud).multiplyScalar(0.45 + loud * 2);
    this.meter.light((i) => clamp(loud * 12.5 - i));

    // The first stick goes forward and back, the second left and right, the third drops the claw.
    const { x, z } = stage.push;
    const pull = phase === "plunging" || phase === "grabbing" ? 1 : 0;
    const [depth, across, drop] = this.sticks;
    depth!.rotation.x = z * 0.42;
    across!.rotation.z = -x * 0.42;
    drop!.rotation.x += (pull * 0.45 - drop!.rotation.x) * 0.25;
    for (const [i, stick] of this.sticks.entries()) {
      const busy = i === 0 ? Math.abs(z) : i === 1 ? Math.abs(x) : pull;
      stick.position.y = 0.2 + Math.sin(time * 40) * 0.01 * busy;
    }

    this.flap.rotation.x = -stage.flap * 1.25 + Math.sin(time * 13) * 0.06 * stage.flap;
  }

  dispose() {
    freeGeometry(this.root);
  }
}

const HOT = new Color("#ff3b2f");
const DUSK = new Color("#5c2433");
const STEEL = new Color("#7f8496");

/** A plump five-pointed star facing +z. */
export function starShape(size: number, depth: number): BufferGeometry {
  const shape = new Shape();
  for (let i = 0; i < 10; i++) {
    const r = (i % 2 ? 0.5 : 1) * size;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return press(shape, depth * 0.4, depth * 0.6, 3);
}
