import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  PlaneGeometry,
  type PerspectiveCamera,
} from "three";
import type { ToyShape } from "../../../shared/contract";
import { box, freeGeometry, Glue, group, solid } from "../kit/build";
import type { Studio } from "../kit/materials";
import { mix } from "../kit/motion";
import { ball, block, drum, ring, carve, stick, type Lump, type V3 } from "../kit/sculpt";
import type { Stage } from "../stage";
import type { Part } from "../world";
import { rayTexture } from "./presents";

const W = "#ffffff";
const CREAM = "#fff3dd";
const INK = "#231b2b";
const STEEL = "#b9c2cf";
const GOLD = "#ffbf3f";

/** `main` takes the prize's colour, `extra` keeps its own. */
type Recipe = { main: Lump[]; extra: Lump[]; size: number; parts?: (glue: Glue) => void };
const add = (d: Lump["d"], color = W, melt = 0.05): Lump => ({ d, color, melt });
const cut = (d: Lump["d"], color = W, melt = 0.04): Lump => ({ d, color, melt, cut: true });
const pair = (make: (side: number) => Lump) => [make(-1), make(1)];

const RECIPES: Record<ToyShape, () => Recipe> = {
  mug: () => ({
    size: 1,
    main: [
      add(ring([0.72, 0, 0], 0.4, 0.13, "z")),
      add(drum([0, 0, 0], 0.72, 0.78, 0.12, 0.76), W, 0.08),
      cut(drum([0, 0.35, 0], 0.6, 0.72, 0.1, 0.63)),
    ],
    extra: [
      add(drum([0, 0.48, 0], 0.61, 0.08, 0.03), "#6b3a1f"),
      add(block([-0.2, 0.62, 0.15], [0.17, 0.13, 0.17], 0.07), CREAM, 0.02),
      add(block([0.2, 0.6, -0.05], [0.16, 0.13, 0.16], 0.07), CREAM, 0.02),
      add(block([0.02, 0.6, 0.38], [0.14, 0.12, 0.14], 0.07), "#ffd9d0", 0.02),
    ],
    parts: (glue) => {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + Math.PI / 2;
        glue.add(box(0.13, 0.34, 0.05, 0.03, 1), CREAM, { p: [Math.cos(a) * 0.16, -0.05 + Math.sin(a) * 0.16, 0.755], r: [0, 0, a - Math.PI / 2] });
      }
    },
  }),
  hat: () => ({
    size: 1.05,
    main: [add(ball([0, 0, 0], [0.86, 0.95, 0.86])), cut(block([0, -1.2, 0], [2, 1, 2], 0.02)),
      ...Array.from({ length: 18 }, (_, i): Lump => {
        const a = (i / 18) * Math.PI * 2;
        return add(stick([Math.sin(a) * 0.85, -0.15, Math.cos(a) * 0.85], [Math.sin(a) * 0.3, 0.86, Math.cos(a) * 0.3], 0.075, 0.03), W, 0.05);
      })],
    extra: [
      ...Array.from({ length: 15 }, (_, i): Lump => {
        const a = (i / 15) * Math.PI * 2;
        return add(stick([Math.sin(a) * 0.86, -0.42, Math.cos(a) * 0.86], [Math.sin(a) * 0.86, -0.12, Math.cos(a) * 0.86], 0.17), CREAM, 0.05);
      }),
      ...Array.from({ length: 12 }, (_, i): Lump => {
        const y = 1 - (2 * (i + 0.5)) / 12;
        const r = Math.sqrt(1 - y * y);
        return add(ball([Math.cos(i * 2.4) * r * 0.2, 1.05 + y * 0.2, Math.sin(i * 2.4) * r * 0.2], 0.16), CREAM, 0.05);
      }),
    ],
  }),
  gadget: () => ({
    size: 1,
    main: [add(block([0, 0, 0], [1.12, 0.66, 0.2], 0.19)), ...pair((s) => add(ball([s * 0.95, -0.24, -0.02], [0.34, 0.5, 0.26])))],
    extra: [
      add(block([0, 0.03, 0.2], [0.58, 0.44, 0.05], 0.04), INK),
      add(block([-0.84, 0.12, 0.24], [0.2, 0.07, 0.06], 0.03), INK, 0.01),
      add(block([-0.84, 0.12, 0.24], [0.07, 0.2, 0.06], 0.03), INK, 0.01),
      add(ball([0.76, 0.02, 0.24], 0.1), "#ff4f5e", 0.01),
      add(ball([0.96, 0.2, 0.22], 0.1), "#ffd23f", 0.01),
    ],
    parts: (glue) => {
      // Something blocky and festive is on the screen.
      const rows = ["....R....", "...GGG...", "...GGG...", "..GGYGG..", ".GRGGGGG.", ".GGGGRGG.", "....B...."];
      const paint: Record<string, string> = { R: "#ff6b5e", G: "#5fe08a", Y: "#ffe26b", B: "#c98a52" };
      rows.forEach((row, y) => [...row].forEach((c, x) => {
        if (paint[c]) glue.add(new BoxGeometry(0.1, 0.1, 0.04), paint[c], { p: [(x - 4) * 0.105, 0.34 - y * 0.105, 0.26] });
      }));
    },
  }),
  plush: () => ({
    size: 1.02,
    main: [
      add(ball([0, -0.45, 0], [0.56, 0.58, 0.48])),
      add(ball([0, 0.4, 0.04], [0.62, 0.54, 0.52]), W, 0.08),
      ...pair((s) => add(ball([s * 0.48, 0.82, 0], [0.23, 0.23, 0.13]), W, 0.06)),
      ...pair((s) => add(stick([s * 0.46, -0.2, 0.1], [s * 0.82, -0.45, 0.3], 0.2, 0.19), W, 0.08)),
      ...pair((s) => add(stick([s * 0.32, -0.85, 0.15], [s * 0.5, -0.9, 0.62], 0.24, 0.25), W, 0.08)),
    ],
    extra: [
      add(ball([0, 0.24, 0.46], [0.27, 0.2, 0.18]), CREAM),
      add(ball([0, 0.34, 0.63], [0.1, 0.07, 0.07]), INK, 0.01),
      ...pair((s) => add(ball([s * 0.23, 0.5, 0.51], 0.075), INK, 0.01)),
      ...pair((s) => add(ball([s * 0.48, 0.82, 0.09], [0.13, 0.13, 0.07]), CREAM, 0.02)),
      ...pair((s) => add(ball([s * 0.5, -0.92, 0.84], [0.15, 0.16, 0.05]), CREAM, 0.02)),
      add(ball([0, -0.45, 0.36], [0.34, 0.38, 0.16]), CREAM, 0.03),
      ...pair((s) => add(ball([s * 0.2, -0.02, 0.5], [0.2, 0.13, 0.1], s * 0.3), "#d3202f", 0.03)),
      add(ball([0, -0.02, 0.56], 0.09), "#a01020", 0.02),
    ],
  }),
  bottle: () => ({
    size: 1.05,
    main: [
      add(drum([0, -0.35, 0], 0.52, 0.72, 0.16)),
      add(ball([0, 0.32, 0], [0.5, 0.3, 0.5]), W, 0.12),
      add(drum([0, 0.7, 0], 0.18, 0.34, 0.05), W, 0.12),
    ],
    extra: [
      add(drum([0, 1.08, 0], 0.22, 0.14, 0.05), GOLD),
      add(ring([0, 0.88, 0], 0.18, 0.05), GOLD, 0.02),
      add(drum([0, -0.35, 0], 0.545, 0.36, 0.04), CREAM, 0.01),
      add(ball([0, -0.35, 0.54], [0.2, 0.2, 0.05]), "#d3202f", 0.01),
    ],
  }),
  shoe: () => ({
    size: 1.05,
    main: [
      add(ball([-0.42, 0.08, 0], [0.5, 0.52, 0.38])),
      add(ball([0.36, -0.2, 0], [0.74, 0.34, 0.4]), W, 0.35),
      cut(ball([-0.48, 0.62, 0], [0.34, 0.34, 0.24]), "#5a4038", 0.05),
    ],
    extra: [
      add(block([0.08, -0.52, 0], [1.06, 0.13, 0.43], 0.12), CREAM),
      add(ball([0.86, -0.3, 0], [0.33, 0.26, 0.37]), CREAM, 0.04),
      ...[0, 1, 2].map((i) => add(stick([0.02 + i * 0.2, 0.27 - i * 0.11, -0.2], [0.06 + i * 0.2, 0.27 - i * 0.11, 0.24], 0.05), CREAM, 0.01)),
      add(stick([-0.62, -0.1, 0.36], [-0.1, -0.32, 0.41], 0.065, 0.05), GOLD, 0.01),
      add(stick([-0.42, 0.12, 0.375], [0.05, -0.24, 0.41], 0.05, 0.05), GOLD, 0.01),
    ],
  }),
  tool: () => ({
    size: 1.08,
    main: [add(stick([0, -1.05, 0], [0, 0.42, 0], 0.17, 0.12)), add(stick([0, -1.02, 0], [0, -0.35, 0], 0.21, 0.18), W, 0.06)],
    extra: [
      add(drum([0, 0.62, 0], 0.2, 0.22, 0.05), STEEL),
      add(stick([0, 0.62, 0], [-0.5, 0.62, 0], 0.16, 0.18), STEEL, 0.05),
      add(ring([-0.56, 0.62, 0], 0.12, 0.13, "x"), "#8f99a8", 0.03),
      add(stick([0.1, 0.64, 0.05], [0.72, 0.46, 0.1], 0.14, 0.05), STEEL, 0.05),
      add(stick([0.1, 0.64, -0.05], [0.72, 0.46, -0.1], 0.14, 0.05), STEEL, 0.05),
      ...[-0.9, -0.7, -0.5].map((y) => add(ring([0, y, 0], 0.19, 0.035), INK, 0.01)),
    ],
  }),
  food: () => ({
    size: 1.05,
    main: [
      add((x, y, z) => {
        const a = Math.atan2(y, x);
        const wave = 0.05 * Math.sin(a * 7) + 0.03 * Math.sin(a * 3 + 1);
        return Math.max(Math.hypot(Math.hypot(x, y) - 0.6, z - 0.05) - 0.4 - wave * 0.5, 0.06 - z - wave * 1.4) * 0.8;
      }),
    ],
    extra: [add(ring([0, 0, 0], 0.6, 0.37, "z"), "#d9954a")],
    parts: (glue) => {
      const colors = ["#fff6e4", "#ffd23f", "#4fd6c8", "#ff5a6e", "#7fdc6a"];
      for (let i = 0; i < 26; i++) {
        const a = i * 2.399;
        const r = 0.6 + Math.sin(i * 5.1) * 0.2;
        const z = 0.05 + Math.sqrt(Math.max(0.01, 0.16 - (r - 0.6) ** 2)) + 0.01;
        glue.add(new CylinderGeometry(0.03, 0.03, 0.16, 6), colors[i % 5]!, { p: [Math.cos(a) * r, Math.sin(a) * r, z], r: [0, 0, i * 1.7] });
      }
    },
  }),
  vehicle: () => ({
    size: 1,
    main: [
      add(block([0, -0.18, 0], [1.08, 0.3, 0.5], 0.17)),
      add(block([-0.12, 0.26, 0], [0.62, 0.36, 0.44], 0.17), W, 0.1),
      ...[-0.62, 0.62].map((x) => cut(ball([x, -0.44, 0.45], [0.33, 0.33, 0.3]))),
    ],
    extra: [
      ...[-0.62, 0.62].flatMap((x) => [0.42, -0.42].flatMap((z) => [
        add(ball([x, -0.45, z], [0.28, 0.28, 0.13]), INK, 0.01),
        add(ball([x, -0.45, z + Math.sign(z) * 0.09], [0.13, 0.13, 0.07]), GOLD, 0.01),
      ])),
      add(block([-0.4, 0.3, 0.41], [0.22, 0.19, 0.05], 0.04), "#bfe6ff", 0.01),
      add(block([0.14, 0.3, 0.41], [0.22, 0.19, 0.05], 0.04), "#bfe6ff", 0.01),
      add(ball([1.05, -0.12, 0.28], 0.1), "#fff2b8", 0.01),
      add(ball([1.05, -0.12, -0.28], 0.1), "#fff2b8", 0.01),
      add(block([1.06, -0.34, 0], [0.07, 0.07, 0.48], 0.05), STEEL, 0.01),
      // A tree on the roof, naturally.
      add(stick([-0.75, 0.76, 0], [0.55, 0.76, 0], 0.24, 0.04), "#1f8a4c", 0.02),
      add(stick([-1.0, 0.76, 0], [-0.7, 0.76, 0], 0.06), "#7a4a25", 0.02),
    ],
  }),
  box: () => ({
    size: 0.98,
    main: [
      add(block([0, -0.3, 0], [0.86, 0.52, 0.66], 0.08)),
      cut(block([0, 0.2, 0], [0.74, 0.3, 0.54], 0.04), "#6a4320"),
      add(stick([-0.78, 0.5, -0.5], [0.78, 0.5, -0.5], 0.1), W, 0.03),
      add(block([0, 0.78, -0.62], [0.86, 0.34, 0.09], 0.08), W, 0.03),
    ],
    extra: [
      ...pair((s) => add(block([s * 0.5, -0.3, 0], [0.09, 0.55, 0.69], 0.03), GOLD, 0.01)),
      add(block([0, -0.02, 0.67], [0.16, 0.18, 0.05], 0.04), GOLD, 0.01),
      add(ball([-0.35, 0.25, 0.1], 0.26), "#ff5a6e", 0.01),
      add(ball([0.12, 0.3, 0.2], 0.25), "#ffd23f", 0.01),
      add(ball([0.45, 0.24, -0.1], 0.24), "#4fd6c8", 0.01),
      add(stick([0.0, 0.2, -0.2], [0.1, 0.95, -0.15], 0.075), CREAM, 0.01),
      add(ball([0.1, 1.02, -0.15], [0.2, 0.2, 0.09]), "#b86bff", 0.01),
    ],
  }),
};
const SHAPES = Object.keys(RECIPES) as ToyShape[];

export class Toys implements Part {
  readonly root = new Group();
  private holder = new Group();
  private built = new Map<ToyShape, Group>();
  private paint;
  private rays: Mesh;
  private halo: Mesh;
  private bench: { shape: ToyShape; work: Generator<void, Group> } | null = null;
  private shown: ToyShape | null = null;
  private tint = "";

  constructor(private studio: Studio, private fine: boolean) {
    this.paint = studio.make({ rough: 0.34, coat: 0.7, grain: 6, depth: 0.008 });
    this.rays = new Mesh(new PlaneGeometry(7.5, 7.5), studio.haze(rayTexture(studio), "#ffc860", 0.8));
    this.halo = new Mesh(new PlaneGeometry(5.6, 5.6), studio.haze(studio.textures.radial, "#ffb648", 0.75));
    this.rays.renderOrder = 2;
    this.halo.renderOrder = 2;
    this.root.add(this.holder, this.rays, this.halo);
    this.root.visible = false;
    // One is ready from the start, so its shaders compile along with everything else.
    this.toy(SHAPES[0]!);
  }

  private toy(shape: ToyShape) {
    const ready = this.built.get(shape);
    if (ready) return ready;
    const work = this.bench?.shape === shape ? this.bench.work : this.make(shape);
    if (this.bench?.shape === shape) this.bench = null;
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
    }
  }

  private *make(shape: ToyShape): Generator<void, Group> {
    const recipe = RECIPES[shape]();
    const bounds: { min: V3; max: V3; cell: number } = {
      min: [-1.4, -1.35, -1.05],
      max: [1.4, 1.5, 1.15],
      cell: this.fine ? 0.055 : 0.085,
    };
    const main = yield* carve(recipe.main, bounds);
    const extra = yield* carve(recipe.extra, bounds);
    const toy = group(solid(main, this.paint), solid(extra, this.studio.lacquer));
    if (recipe.parts) {
      const glue = new Glue();
      recipe.parts(glue);
      toy.add(glue.mesh(this.studio.lacquer, "none"));
    }
    toy.scale.setScalar(recipe.size);
    toy.visible = false;
    this.built.set(shape, toy);
    this.holder.add(toy);
    return toy;
  }

  /** Works on the next toy for a couple of milliseconds a frame, so no unwrap ever hitches. */
  private sculptAhead() {
    if (!this.bench) {
      const shape = SHAPES.find((s) => !this.built.has(s));
      if (!shape) return;
      this.bench = { shape, work: this.make(shape) };
    }
    const end = performance.now() + 2;
    while (performance.now() < end)
      if (this.bench.work.next().done) {
        this.bench = null;
        return;
      }
  }

  update(stage: Stage, camera: PerspectiveCamera) {
    const { toy, time } = stage;
    this.sculptAhead();
    this.root.visible = toy.scale > 0.01 && toy.prize !== null;
    if (!this.root.visible || !toy.prize) return;
    if (toy.prize.shape !== this.shown) {
      if (this.shown) this.toy(this.shown).visible = false;
      this.shown = toy.prize.shape;
      this.toy(this.shown).visible = true;
    }
    if (toy.prize.color !== this.tint) {
      this.tint = toy.prize.color;
      this.paint.color.set("#c8ced8").setStyle(this.tint);
    }
    const size = toy.scale * mix(1.42, 1.4, stage.layout.tall);
    this.holder.position.copy(toy.at);
    this.holder.scale.setScalar(size);
    // Turns to show itself off, but always comes back to its best side.
    this.holder.rotation.set(0.12 + Math.sin(time * 1.3) * 0.08, Math.sin(time * 1.1) * 0.75, Math.sin(time * 1.7) * 0.05);
    for (const [mesh, power] of [[this.rays, 1], [this.halo, 1]] as const) {
      mesh.position.copy(toy.at);
      mesh.position.z -= 1.35;
      mesh.quaternion.copy(camera.quaternion);
      mesh.scale.setScalar(toy.scale * power * (1 + 0.05 * Math.sin(time * 5)));
    }
    this.rays.rotateZ(time * 0.35);
  }

  dispose() {
    freeGeometry(this.root);
  }
}
