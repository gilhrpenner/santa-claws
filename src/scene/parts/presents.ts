import {
  CylinderGeometry,
  Group,
  Mesh,
  PlaneGeometry,
  PointLight,
  TorusGeometry,
  type BufferGeometry,
  type Material,
  type PerspectiveCamera,
} from "three";
import { SLOTS, type Tier } from "../../../shared/contract";
import { box, freeGeometry, Glue, group, solid } from "../kit/build";
import { letterGeometry } from "../kit/letters";
import type { Studio } from "../kit/materials";
import { clamp, mix } from "../kit/motion";
import { ball, sculpt, stick, type Lump } from "../kit/sculpt";
import { JACKPOT, PRESENT, type Stage } from "../stage";
import type { Part } from "../world";

export const WRAP = {
  1: { paper: "#c08a52", ribbon: "#f4e3c3" },
  2: { paper: "#19b5b0", ribbon: "#e3202f" },
  3: { paper: "#ffc53d", ribbon: "#b30f2a" },
  4: { paper: "#e23bd0", ribbon: "#ffd75a" },
} as const;

/** A plump satin bow sitting on the origin. */
function bow(color: string, size: number, loops: 1 | 2, cell: number): BufferGeometry {
  const lumps: Lump[] = [];
  for (let l = 0; l < loops; l++)
    for (const side of [-1, 1]) {
      const y = 0.13 + l * 0.15;
      const reach = l ? 0.19 : 0.3;
      lumps.push(
        { d: ball([side * reach, y, l * 0.05], [0.27 - l * 0.06, 0.17, 0.15], side * (0.3 + l * 0.5)), color, melt: 0.03 },
        { d: ball([side * (reach + 0.04), y, 0.1 + l * 0.05], [0.14, 0.075, 0.14], side * (0.3 + l * 0.5)), color: "#5a0712", melt: 0.03, cut: true },
      );
    }
  for (const side of [-1, 1])
    lumps.push({ d: stick([0, 0.08, 0.05], [side * 0.34, 0.0, 0.3], 0.07, 0.09), color, melt: 0.04 });
  lumps.push({ d: ball([0, 0.13, 0.08], [0.13, 0.12, 0.13]), color, melt: 0.03 });
  const geometry = sculpt(lumps, { min: [-0.65, -0.15, -0.25], max: [0.65, 0.55, 0.5], cell, crease: 0.5 });
  return geometry.scale(size, size, size);
}

export class Presents implements Part {
  readonly root = new Group();
  private views: { root: Group; tiers: Record<Tier, Group> }[] = [];
  private jackpot: { root: Group; lid: Group; light: PointLight; rays: Mesh; halo: Mesh; mark: Mesh };
  private glints: Mesh[] = [];

  constructor(private studio: Studio, fine: boolean) {
    const cell = fine ? 0.036 : 0.055;
    const paper = studio.make({
      rough: 0.86,
      painted: false,
      grain: 9,
      depth: 0.035,
      aimed: true,
      pattern: /* glsl */ `{
        float f = lumps(vRest * vec3(60.0, 9.0, 60.0)) * 0.6 + lumps(vRest * 26.0) * 0.4;
        diffuseColor.rgb = mix(vec3(0.43, 0.215, 0.085), vec3(0.58, 0.32, 0.135), f);
      }`,
    });
    const striped = studio.make({
      rough: 0.42,
      coat: 0.35,
      painted: false,
      grain: 5,
      depth: 0.008,
      aimed: true,
      pattern: /* glsl */ `{
        float s = vRest.x + vRest.y + vRest.z;
        diffuseColor.rgb = mix(vec3(0.0, 0.42, 0.4), vec3(1.0, 0.95, 0.86), band(s * 2.7, 0.5));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.0, 0.62, 0.56), band(s * 2.7 + 0.5, 0.86));
      }`,
    });
    const foil = studio.make({ color: "#ffc43a", rough: 0.24, metal: 0.72, coat: 0.6, painted: false, grain: 3, depth: 0.012, env: 1.8, glow: "#6b3a00", aimed: true });
    const satin = studio.make({ rough: 0.42, coat: 0.3, fuzz: "#ffb0a0", grain: 8, depth: 0.006, aimed: true });
    const twine = studio.make({ rough: 0.95, grain: 26, depth: 0.03, aimed: true });
    const papers: Record<Tier, Material> = { 1: paper, 2: striped, 3: foil };

    const shapes = {} as Record<Tier, { body: BufferGeometry; trim: BufferGeometry }>;
    for (const tier of [1, 2, 3] as const) {
      const [w, h, d] = PRESENT[tier];
      const ribbon = WRAP[tier].ribbon;
      const trim = new Glue();
      if (tier === 1) {
        // Butcher's twine, tied by someone in a hurry.
        for (const o of [-0.035, 0.035]) {
          trim.add(box(w + 0.05, 0.045, 0.05, 0.02), ribbon, { p: [0, h + 0.005, o], r: [0, 0.05, 0] });
          trim.add(box(w + 0.05, 0.045, 0.05, 0.02), ribbon, { p: [0, h * 0.46 + o, d / 2 + 0.01], r: [0, 0, -0.04] });
          trim.add(box(0.05, h + 0.04, 0.045, 0.02), ribbon, { p: [o - 0.08, h / 2, d / 2 + 0.015] });
          trim.add(box(0.05, 0.045, d + 0.05, 0.02), ribbon, { p: [o - 0.08, h + 0.01, 0] });
        }
        for (const side of [-1, 1])
          trim
            .add(new TorusGeometry(0.13, 0.026, 6, 16), ribbon, { p: [side * 0.13 - 0.08, h + 0.09, 0.03], r: [1.1, 0, side * 0.5], s: [1.3, 0.8, 1] })
            .add(new CylinderGeometry(0.022, 0.022, 0.26, 6), ribbon, { p: [side * 0.14 - 0.08, h + 0.05, 0.16], r: [1.2, 0, side * 0.7] });
        trim.add(box(0.34, 0.22, 0.03, 0.03), "#fff6e2", { p: [0.27, h * 0.72, d / 2 + 0.03], r: [0, 0, -0.16] });
        trim.add(box(0.2, 0.03, 0.035, 0.01), "#c2182a", { p: [0.27, h * 0.72, d / 2 + 0.035], r: [0, 0, -0.16] });
      } else {
        const r = tier === 3 ? 0.27 : 0.2;
        trim
          .add(box(r, h + 0.05, d + 0.05, 0.03), ribbon, { p: [0, h / 2, 0] })
          .add(box(w + 0.05, h + 0.05, r, 0.03), ribbon, { p: [0, h / 2, 0] });
        trim.add(bow(ribbon, tier === 3 ? 1.12 : 0.88, tier === 3 ? 2 : 1, cell), null, { p: [0, h + 0.02, 0.04] });
      }
      const body = box(w, h, d, 0.07, 3);
      body.deleteAttribute("uv");
      // Centred on the middle of the box, so it can tumble.
      shapes[tier] = { body, trim: trim.geometry().translate(0, -h / 2, 0) };
    }

    for (const _ of SLOTS) {
      const root = new Group();
      const tiers = {} as Record<Tier, Group>;
      for (const tier of [1, 2, 3] as const) {
        const { body, trim } = shapes[tier];
        tiers[tier] = group(solid(body, papers[tier]), solid(trim, tier === 1 ? twine : satin));
        root.add(tiers[tier]);
      }
      this.views.push({ root, tiers });
      this.root.add(root);
    }

    const sparkle = studio.light(studio.textures.star, "#fff0b8", 0.95);
    const quad = new PlaneGeometry(1, 1);
    for (let i = 0; i < 6; i++) {
      const glint = new Mesh(quad, sparkle);
      glint.renderOrder = 6;
      this.glints.push(glint);
      this.root.add(glint);
    }

    this.jackpot = this.buildJackpot(cell);
    this.root.add(this.jackpot.root, this.jackpot.light, this.jackpot.rays, this.jackpot.halo);
  }

  private buildJackpot(cell: number) {
    const { studio } = this;
    const { w, h } = JACKPOT;
    const wrap = studio.make({
      rough: 0.25,
      coat: 0.8,
      painted: false,
      depth: 0,
      env: 1.2,
      pattern: /* glsl */ `{
        float s = vRest.x * 0.7 + vRest.y * 0.9 + vRest.z * 0.5;
        vec3 hue = 0.5 + 0.5 * cos(6.2831853 * (s * 0.32 + vec3(0.0, 0.33, 0.67)) + vec3(0.2, 3.4, 5.6));
        diffuseColor.rgb = mix(vec3(0.75, 0.02, 0.5), hue * vec3(1.0, 0.25, 1.0), 0.45);
      }`,
      glow: "#7a0f8f",
    });
    wrap.emissiveIntensity = 0.4;
    const ribbon = studio.gold;
    const base = box(w, h, w * 0.92, 0.1).translate(0, h / 2, 0);
    base.deleteAttribute("uv");
    const straps = new Glue()
      .add(box(0.24, h + 0.03, w * 0.92 + 0.05, 0.04), "#fff", { p: [0, h / 2, 0] })
      .geometry();
    const lidShape = box(w + 0.16, 0.34, w * 0.92 + 0.16, 0.1).translate(0, 0.17, 0);
    lidShape.deleteAttribute("uv");
    const lidTrim = new Glue()
      .add(box(0.24, 0.38, w * 0.92 + 0.21, 0.04), "#fff", { p: [0, 0.17, 0] })
      .add(box(w + 0.21, 0.38, 0.24, 0.04), "#fff", { p: [0, 0.17, 0] })
      .add(bow("#fff", 1.35, 2, cell), null, { p: [0, 0.34, 0.05] })
      .geometry();
    const seam = new Mesh(box(w - 0.1, 0.3, w * 0.8, 0.02), studio.glowing("#fff1b0", 3));
    seam.position.y = h - 0.06;
    const lid = group(solid(lidShape, wrap), solid(lidTrim, ribbon));
    lid.position.y = h;
    const markShape = letterGeometry("?", 0.06, 0.03, 5);
    const mark = new Mesh(markShape, studio.glowing("#fff3c4", 1.7));
    mark.scale.setScalar(1.05);
    mark.position.set(0, 0.26, w * 0.46 + 0.03);
    const root = group(solid(base, wrap), solid(straps, ribbon), seam, lid, mark);

    const light = new PointLight("#ff7be0", 0, 9, 1.3);
    const rays = new Mesh(new PlaneGeometry(8.4, 8.4), studio.light(rayTexture(studio), "#ff9df0", 0.6));
    rays.renderOrder = 3;
    const halo = new Mesh(new PlaneGeometry(5, 5), studio.light(studio.textures.radial, "#ff4fd0", 0.4));
    halo.renderOrder = 3;
    return { root, lid, light, rays, halo, mark };
  }

  update(stage: Stage, camera: PerspectiveCamera) {
    const { time, slots, jackpot } = stage;
    slots.forEach((slot, i) => {
      const { root, tiers } = this.views[i]!;
      root.visible = slot.shown;
      if (!slot.shown) return;
      for (const tier of [1, 2, 3] as const) tiers[tier].visible = tier === slot.tier;
      root.position.copy(slot.at);
      root.quaternion.copy(slot.turn);
      root.scale.set(slot.scale * (1 + slot.squash * 0.5), slot.scale * (1 - slot.squash), slot.scale * (1 + slot.squash * 0.5));
    });

    // Glints wander over whichever presents are gold.
    const golds = slots.filter((slot) => slot.tier === 3 && slot.shown && slot.scale > 0.8);
    this.glints.forEach((glint, i) => {
      const target = jackpot.shown > 0.6 ? jackpot : golds[i % Math.max(1, golds.length)];
      const beat = (time * 0.55 + i * 0.37) % 1;
      glint.visible = Boolean(target) && beat < 0.4;
      if (!target || !glint.visible) return;
      const step = Math.floor(time * 0.55 + i * 0.37);
      const u = Math.sin(step * 12.9 + i * 4.1);
      const v = Math.sin(step * 7.7 + i * 9.3);
      glint.position.set(target.at.x + u * 0.56, target.at.y + 0.1 + v * 0.48, target.at.z + 0.66);
      glint.quaternion.copy(camera.quaternion);
      glint.rotateZ(time * 0.9);
      glint.scale.setScalar(0.95 * Math.sin((beat / 0.4) * Math.PI));
    });

    const { root, lid, light, rays, halo, mark } = this.jackpot;
    const shown = clamp(jackpot.shown);
    root.visible = shown > 0.02;
    rays.visible = halo.visible = root.visible;
    light.intensity = shown * (7 + 3 * Math.sin(time * 7)) * (0.5 + jackpot.excite);
    const { h } = JACKPOT;
    light.position.copy(jackpot.at);
    light.position.y += 1.1;
    light.position.z += 0.7;
    if (!root.visible) return;
    const size = mix(0.3, 1, shown);
    root.scale.setScalar(size);
    root.quaternion.copy(jackpot.turn);
    root.position.set(0, (-h / 2) * size, 0).applyQuaternion(jackpot.turn).add(jackpot.at);
    root.rotateZ(Math.sin(time * 5.2) * 0.06 * jackpot.excite * (1 - jackpot.held));
    lid.position.y = h + jackpot.open * 0.2 + Math.max(0, Math.sin(time * 10.4)) * 0.06 * jackpot.excite;
    lid.rotation.set(-jackpot.open * 0.25, 0, Math.sin(time * 10.4) * 0.05 * jackpot.excite);
    mark.scale.setScalar(1.05 + 0.06 * Math.sin(time * 7));
    const quiet = 1 - 0.55 * jackpot.held;
    for (const [mesh, back, spread] of [[rays, 0.75, 1], [halo, 0.72, 0.9]] as const) {
      mesh.position.copy(jackpot.at);
      mesh.position.y += 0.3;
      mesh.position.z -= back;
      mesh.quaternion.copy(camera.quaternion);
      mesh.scale.setScalar(spread * shown * quiet * (0.86 + 0.14 * jackpot.excite * Math.sin(time * 4)));
    }
    rays.rotateZ(time * 0.4);
  }

  dispose() {
    freeGeometry(this.root);
  }
}

export function rayTexture(studio: Studio) {
  return studio.paint(256, 256, (ctx) => {
    ctx.translate(128, 128);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const wide = i % 2 ? 0.075 : 0.13;
      const g = ctx.createRadialGradient(0, 0, 6, 0, 0, i % 2 ? 100 : 126);
      g.addColorStop(0, "rgba(255,255,255,0.85)");
      g.addColorStop(0.35, "rgba(255,255,255,0.4)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 127, a - wide, a + wide);
      ctx.fill();
    }
  });
}
