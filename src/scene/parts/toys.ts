import {
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Shape,
  Vector3,
  type PerspectiveCamera,
  type Texture,
} from "three";
import { FLIP_MS, UNWRAP_MOTION_MS } from "../../../shared/timing";
import { freeGeometry } from "../kit/build";
import type { Studio } from "../kit/materials";
import { clamp, mix, smooth } from "../kit/motion";
import type { Stage } from "../stage";
import type { Part } from "../world";
import { CARD_HEIGHT, CARD_WIDTH, cardUV, partnerSheet, printPrize, sponsorStock } from "./cards";
import { CREDIT, OPEN, rayTexture, SHOW_RADIUS, showPose, SPLIT } from "./presents";

const spot = new Vector3();
const destination = new Vector3();

/** A thin, rounded brass edge catches the light when the insert is edge-on. */
function edge() {
  const x = CARD_WIDTH * 0.49;
  const y = CARD_HEIGHT * 0.48;
  const r = 0.092;
  const shape = new Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.quadraticCurveTo(x, -y, x, -y + r);
  shape.lineTo(x, y - r);
  shape.quadraticCurveTo(x, y, x - r, y);
  shape.lineTo(-x + r, y);
  shape.quadraticCurveTo(-x, y, -x, y - r);
  shape.lineTo(-x, -y + r);
  shape.quadraticCurveTo(-x, -y, -x + r, -y);
  return new ExtrudeGeometry(shape, {
    depth: 0.018,
    bevelThickness: 0.004,
    bevelSize: 0.005,
    bevelSegments: 2,
    curveSegments: 6,
  }).translate(0, 0, -0.009);
}

/** The card that comes out of the winning capsule. */
export class Toys implements Part {
  readonly root = new Group();
  private holder = new Group();
  private logo = new PlaneGeometry(CARD_WIDTH * 0.86, CARD_HEIGHT * 0.86);
  private reverse: Texture;
  private rays: Mesh;
  private halo: Mesh;
  private printed = "";
  private partner = -1;

  constructor(studio: Studio, fine: boolean) {
    // The demo has no page copy to trigger either webfont before the first reveal.
    void Promise.allSettled([document.fonts.load('400 88px "Lilita One"'), document.fonts.load("1000 51px Nunito")]);
    const width = fine ? 1024 : 768;
    this.reverse = studio.paint(width, width / 2, () => {});
    const face = (geometry: PlaneGeometry, map: Texture) =>
      new Mesh(geometry, studio.own(new MeshBasicMaterial({ map, alphaTest: 0.45, fog: false })));
    const front = face(new PlaneGeometry(CARD_WIDTH, CARD_HEIGHT), sponsorStock(studio));
    front.position.z = 0.014;
    const mark = face(this.logo, partnerSheet(studio));
    mark.position.set(0, -0.047, 0.017);
    const back = face(new PlaneGeometry(CARD_WIDTH, CARD_HEIGHT), this.reverse);
    back.rotation.y = Math.PI;
    back.position.z = -0.014;
    this.holder.add(new Mesh(edge(), studio.gold), front, mark, back);

    this.rays = new Mesh(new PlaneGeometry(12, 12), studio.light(rayTexture(studio), "#ffd57c", 0.62));
    this.halo = new Mesh(new PlaneGeometry(9, 9), studio.light(studio.textures.radial, "#ffb349", 0.55));
    this.root.add(this.holder, this.rays, this.halo);
    this.root.visible = false;
  }

  update(stage: Stage, camera: PerspectiveCamera) {
    const { reveal, toy, time, state } = stage;
    // Let the sponsor face emerge between the parting shells, before the burst.
    const emerge = smooth(SPLIT, CREDIT, reveal);
    const opening = emerge > 0;
    this.root.visible = !!toy.prize && (opening || toy.scale > 0.01);
    if (!this.root.visible || !toy.prize) return;
    const key = toy.prize.name + "|" + toy.prize.cents;
    if (this.printed !== key) {
      printPrize(this.reverse, toy.prize);
      this.printed = key;
    }
    const slot = stage.risky ? stage.jackpotSlot : state.targetSlot;
    const partner = slot === null ? Math.max(0, this.partner) : stage.partners[slot]!;
    if (partner !== this.partner) {
      const { u, v, w, h } = cardUV(partner);
      const uv = this.logo.getAttribute("uv");
      uv.setXY(0, u, v + h)
        .setXY(1, u + w, v + h)
        .setXY(2, u, v)
        .setXY(3, u + w, v);
      uv.needsUpdate = true;
      this.partner = partner;
    }

    const { holder } = this;
    // Hold the credit square to the lens. The midpoint stays at CARD_FACE_MS,
    // when the rest of the game can name the gift.
    const t = opening ? clamp(((reveal - OPEN) * UNWRAP_MOTION_MS) / FLIP_MS) : 1;
    const flip = smooth(0.26, 0.78, t);
    const travel = smooth(0, 1, t);
    const keep = opening ? 1 : clamp(toy.scale);
    showPose(stage, camera, holder.position, holder.quaternion);
    stage.spotlight(spot);
    destination.copy(toy.at);
    destination.x += (mix(-1.55, -0.95, stage.layout.tall) - spot.x) * keep;
    destination.y += 3.35 * keep;
    destination.z += 1.15 * keep;
    holder.position.lerp(destination, travel);
    holder.position.y += 0.62 * Math.sin(t * Math.PI);
    holder.quaternion.slerp(camera.quaternion, opening ? emerge : 1);
    holder.rotateY(Math.PI * flip);
    holder.rotateZ(0.085 * Math.sin(t * Math.PI) + 0.014 * Math.sin(time * 1.45) * travel);
    const size = mix(3.75, 4.35, stage.layout.tall);
    const lift = mix(SHOW_RADIUS, size, emerge) * emerge;
    holder.scale.setScalar(opening ? lift * (1 + 0.04 * Math.sin(t * Math.PI)) : size * keep);

    for (const mesh of [this.rays, this.halo]) {
      mesh.position.copy(holder.position);
      mesh.position.z -= 1.1 + 3.65 * Math.sin(flip * Math.PI);
      mesh.quaternion.copy(camera.quaternion);
      mesh.scale.setScalar(toy.scale * (1 + 0.04 * Math.sin(time * 4)));
    }
    this.rays.rotateZ(time * 0.25);
  }

  dispose() {
    freeGeometry(this.root);
  }
}
