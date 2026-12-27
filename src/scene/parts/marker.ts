import { AdditiveBlending, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, TorusGeometry } from "three";
import { freeGeometry, Glue } from "../kit/build";
import type { Studio } from "../kit/materials";
import { clamp, ease, mix } from "../kit/motion";
import { pileHeight, PRESENT, type Stage } from "../stage";
import type { Part } from "../world";

const POOR = new Color("#ff3b30");
const FAIR = new Color("#ffb62e");
const GOOD = new Color("#46f08a");
const tint = new Color();

/**
 * Shows where he would land: a ring of light thrown on the heap itself, under a soft column that
 * stands on it, so depth reads at a glance. It tightens and turns green as the grip improves.
 */
export class Marker implements Part {
  readonly root = new Group();
  private ring = new Group();
  private paint: MeshBasicMaterial[];
  private beam: Mesh;
  private haze: MeshBasicMaterial;
  private shown = 0;
  private grip = 0;
  private height = 1.5;

  constructor(private studio: Studio) {
    this.haze = studio.own(
      new MeshBasicMaterial({ color: "#fff", transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide }),
    );
    // Fades out towards the top.
    this.haze.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying float vUp;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvUp = position.y;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vUp;")
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= pow(1.0 - vUp, 1.8);");
    };
    // Bright where it is in the open, faint where toys are in the way, so it never disappears.
    this.paint = [
      studio.own(new MeshBasicMaterial({ transparent: true })),
      studio.own(new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false })),
    ];
    const arcs = new Glue();
    for (let i = 0; i < 4; i++) arcs.add(new TorusGeometry(1, 0.085, 10, 20, Math.PI * 0.38), null, { r: [Math.PI / 2, 0, (i * Math.PI) / 2] });
    const hoop = arcs.geometry();
    this.paint.forEach((paint, i) => {
      const mesh = new Mesh(hoop, paint);
      mesh.renderOrder = 5 - i;
      this.ring.add(mesh);
    });
    this.beam = new Mesh(new CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0), this.haze);
    this.beam.renderOrder = 4;
    this.root.add(this.ring, this.beam);
  }

  update(stage: Stage) {
    const { dt, time, phase, state, santa } = stage;
    const live = phase === "aiming" || phase === "risking" || (phase === "plunging" && stage.progress < 0.75);
    this.shown = ease(this.shown, live ? 1 : 0, 9, dt);
    const { spot, tint: glow, turn } = this.studio.aim;
    spot.value.w = this.shown;
    this.root.visible = this.shown > 0.02;
    if (!this.root.visible) return;
    this.grip = ease(this.grip, clamp(state.grip), 14, dt);
    const g = this.grip;
    tint.copy(POOR);
    if (g < 0.4) tint.lerp(FAIR, clamp((g - 0.12) / 0.28));
    else tint.copy(FAIR).lerp(GOOD, clamp((g - 0.4) / 0.2));
    glow.value.copy(tint);
    const { x, z } = santa.at;
    const r = mix(1.18, 0.98, clamp(g / 0.8)) * (1 + 0.03 * Math.sin(time * 9)) * mix(1.5, 1, this.shown);
    spot.value.set(x, z, r, this.shown);
    turn.value = time * mix(0.1, 0.4, g);

    this.haze.color.copy(tint);
    this.haze.opacity = this.shown * (0.26 + 0.05 * Math.sin(time * 6));
    this.paint.forEach((paint, i) => {
      paint.color.copy(tint).multiplyScalar(i ? 1 : 1.35);
      paint.opacity = this.shown * (i ? 0.45 : 1);
    });
    // Stand on whatever he would land on.
    let top = pileHeight(x, z);
    for (const slot of stage.slots)
      if (slot.shown && slot.held < 0.5 && Math.hypot(slot.at.x - x, slot.at.z - z) < 0.72) top = Math.max(top, slot.at.y + PRESENT[slot.tier][1] / 2 + 0.3);
    this.height = ease(this.height, top, 12, dt);
    this.root.position.set(x, 0, z);
    this.ring.position.y = this.height - 0.42 + 0.05 * Math.sin(time * 5);
    this.ring.rotation.y = -turn.value * 6.283;
    this.ring.scale.setScalar(r);
    this.beam.position.y = this.height - 0.5;
    this.beam.scale.set(r, 2.2, r);
  }

  dispose() {
    freeGeometry(this.root);
  }
}
