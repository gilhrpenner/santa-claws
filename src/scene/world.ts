import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  Fog,
  FrontSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PMREMGenerator,
  PerspectiveCamera,
  PointLight,
  Scene,
  SpotLight,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import type { SceneQuality, SceneState } from "../../shared/contract";
import { Camera, tallness } from "./camera";
import { createStudio, fillSoft, type Studio } from "./kit/materials";
import { Cabinet } from "./parts/cabinet";
import { Crane } from "./parts/crane";
import { Effects } from "./parts/effects";
import { Grinch } from "./parts/grinch";
import { Outside } from "./parts/outside";
import { Pile } from "./parts/pile";
import { Presents } from "./parts/presents";
import { Santa } from "./parts/santa";
import { Toys } from "./parts/toys";
import { INNER_X, INNER_Z, layoutFor, Stage, type Layout } from "./stage";
import { tellHits, view } from "./view";

/** Height of the main lamp. */
const LAMP = 100;

/** A part of the diorama. Parts read the stage and move themselves; they never write to it. */
export type Part = {
  root: Group;
  update?: (stage: Stage, camera: PerspectiveCamera) => void;
  arrange?: (layout: Layout) => void;
  dispose: () => void;
};

function glowBox(generator: PMREMGenerator, walls: string, panels: [string, number, number[], number[]][]) {
  const scene = new Scene();
  const cube = new BoxGeometry();
  const materials: MeshBasicMaterial[] = [];
  const add = (color: string, power: number, position: number[], size: number[], inside = false) => {
    const material = new MeshBasicMaterial({ color, side: inside ? BackSide : FrontSide });
    material.color.multiplyScalar(power);
    materials.push(material);
    const mesh = new Mesh(cube, material);
    mesh.position.set(position[0]!, position[1]!, position[2]!);
    mesh.scale.set(size[0]!, size[1]!, size[2]!);
    scene.add(mesh);
  };
  add(walls, 1, [0, 0, 0], [20, 14, 20], true);
  for (const panel of panels) add(...panel);
  const target = generator.fromScene(scene, 0.03);
  cube.dispose();
  for (const material of materials) material.dispose();
  return target;
}

export class World {
  readonly root = new Group();
  readonly stage = new Stage();
  readonly studio: Studio;
  readonly santa: Santa;
  private parts: Part[] = [];
  private lens = new Camera();
  private envs: WebGLRenderTarget[];
  private aspect = 0;
  /** The last camera used, so the demo can find things on screen. */
  camera: PerspectiveCamera | null = null;
  /** Frames left of the dress rehearsal; the picture is worth showing once this is 0. */
  warming = 2;
  private backstage: { object: Object3D; visible: boolean; frustumCulled: boolean }[] = [];
  private lights: { key: SpotLight; fill: PointLight };

  constructor(renderer: WebGLRenderer, scene: Scene, readonly quality: SceneQuality) {
    this.stage.calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = quality === "high";
    // Warm lamps inside the cabinet, a cold moonlit sky and a string of lamps outside.
    // Reuse one PMREMGenerator so its blur shaders are only compiled once.
    const pmrem = new PMREMGenerator(renderer);
    const warm = glowBox(pmrem, "#4a3426", [
      ["#ffeccb", 4.2, [0, 6.6, 3], [10, 0.4, 5]],
      ["#ffd6a0", 3, [-9.5, 2, 4], [0.4, 7, 3]],
      ["#ffdfb4", 3, [9.5, 2, 4], [0.4, 7, 3]],
      ["#ffe9c8", 1.6, [0, 1, 9.6], [9, 3, 0.3]],
      ["#7fb4ff", 1.6, [0, 3, -9.6], [16, 4, 0.3]],
    ]);
    const cold = glowBox(pmrem, "#0f1b40", [
      ["#a9c8ff", 3.4, [-3, 6.7, 1], [11, 0.3, 3.2]],
      ["#cfe0ff", 5, [-9.7, 3, 3.5], [0.3, 6, 1.5]],
      ["#6f95ff", 2.2, [9.7, 2.5, 1], [0.3, 7, 2.4]],
      ["#ffd2a0", 3.2, [2.5, 4.4, 9.7], [8, 0.8, 0.3]],
      ["#ffb765", 1.5, [-5, -0.5, 9.7], [3, 3, 0.3]],
      ["#3f5fb8", 0.8, [0, 1.5, -9.7], [19, 6, 0.3]],
      ["#8fa6dc", 0.55, [0, -6.8, 0], [19, 0.3, 19]],
    ]);
    pmrem.dispose();
    this.envs = [warm, cold];
    this.studio = createStudio(fine, warm.texture, cold.texture);

    scene.background = new Color("#0a1533");
    scene.fog = new Fog("#1a2c66", 34, 125);

    const sky = new HemisphereLight("#7fa0ff", "#33406e", 0.2);
    const moon = new DirectionalLight("#8fb2ff", 1.15);
    moon.position.set(-14, 20, -16);
    // Overhead lamp inside the cabinet.
    // A soft-edged stencil keeps it inside the glass. It must stay the first spotlight.
    const key = new SpotLight("#ffe3bf", 4.4, 0, 0.09, 0, 0);
    key.map = this.studio.paint(256, 256, (ctx) => {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, 256, 256);
      const w = (256 * (INNER_X + 0.3)) / (LAMP * Math.tan(0.09));
      const h = (256 * (INNER_Z + 0.3)) / (LAMP * Math.tan(0.09));
      fillSoft(ctx, "#fff", 5, () => ctx.rect(128 - w / 2, 128 - h / 2, w, h));
    });
    key.castShadow = true;
    key.position.set(0, LAMP, 0);
    key.shadow.mapSize.setScalar(fine ? 2048 : 1024);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.05;
    key.shadow.radius = fine ? 4 : 2.5;
    key.shadow.camera.near = LAMP - 16;
    key.shadow.camera.far = LAMP + 4;
    // From beside the player: his face, the sign, the console.
    const front = new SpotLight("#fff0e0", 1.75, 0, 0.5, 0.6, 0);
    front.position.set(-9, 13, 27);
    front.target.position.set(0, 4, 0);
    const fill = new PointLight("#ffc894", 8, 26, 1.1);
    this.lights = { key, fill };
    this.root.add(sky, moon, key, key.target, front, front.target, fill);

    this.santa = new Santa(this.studio, fine);
    this.root.add(this.santa.root);
    this.add(new Outside(this.studio, fine));
    this.add(new Cabinet(this.studio, fine));
    this.add(new Crane(this.studio, fine));
    this.add(new Pile(this.studio, fine));
    this.add(new Presents(this.studio, fine));
    this.add(new Toys(this.studio, fine));
    this.add(new Grinch(this.studio));
    this.add(new Effects(this.studio, fine));
  }

  private add<T extends Part>(part: T) {
    this.parts.push(part);
    this.root.add(part.root);
    return part;
  }

  resize(aspect: number) {
    if (Math.abs(aspect - this.aspect) < 0.001) return;
    this.aspect = aspect;
    const layout = layoutFor(tallness(aspect));
    this.stage.layout = layout;
    this.lights.fill.position.set(0, layout.railY - 0.6, 2.6);
    for (const part of this.parts) part.arrange?.(layout);
  }

  update(state: SceneState, dt: number, camera: PerspectiveCamera) {
    this.camera = camera;
    for (const { object, ...was } of this.backstage) Object.assign(object, was);
    this.backstage.length = 0;
    this.resize(camera.aspect);
    this.stage.curtain = this.warming > 0;
    this.stage.update(state, dt);
    tellHits(this.stage.hits);
    if (view.party) this.cheer();
    this.santa.update(this.stage);
    for (const part of this.parts) part.update?.(this.stage, camera);
    this.lens.update(camera, this.stage.layout, this.stage, camera.aspect);
    this.stage.bursts.length = 0;
    this.rehearse();
  }

  /** Confetti over the winners, a handful at a time. */
  private cheer() {
    const { time, dt, layout } = this.stage;
    const beat = 0.7;
    if (Math.floor(time / beat) === Math.floor((time - dt) / beat)) return;
    const turn = Math.floor(time / beat);
    const at = new Vector3(Math.sin(turn * 2.4) * 4.6, layout.railY - 2.5 - (turn % 3) * 1.6, 5.4);
    this.stage.burst({ kind: "confetti", at, power: 0.8 });
  }

  /** Puts everything on stage for one hidden frame, so no prop compiles its shaders mid-show. */
  private rehearse() {
    if (this.warming === 0 || !this.santa.ready) return;
    this.warming--;
    if (this.warming !== 1) return;
    this.root.traverse((object) => {
      this.backstage.push({ object, visible: object.visible, frustumCulled: object.frustumCulled });
      object.visible = true;
      object.frustumCulled = false;
    });
  }

  dispose() {
    for (const part of this.parts) part.dispose();
    this.santa.dispose();
    this.lights.key.dispose();
    this.studio.dispose();
    for (const env of this.envs) env.dispose();
  }
}
