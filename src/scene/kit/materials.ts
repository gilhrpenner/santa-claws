import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DoubleSide,
  FrontSide,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  ShaderChunk,
  SRGBColorSpace,
  Vector4,
  type ColorRepresentation,
  type Material,
  type Texture,
} from "three";

const NOISE = /* glsl */ `
varying vec3 vRest;
float hash3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.17, 0.13));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float lumps(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float band(float s, float w) {
  float f = abs(fract(s) - 0.5) * 2.0;
  float aa = max(fwidth(s) * 1.5, 0.001);
  return smoothstep(w - aa, w + aa, f);
}
`;

type Tactile = {
  /** Lumps per unit, so painted wood, felt and clay look handled rather than computed. */
  grain?: number | [number, number, number];
  depth?: number;
  /** GLSL that may edit \`diffuseColor.rgb\` from \`vRest\` (shape-space position). */
  pattern?: string;
  /** The geometry carries a \`rest\` attribute because its shape changes. */
  rest?: boolean;
  /** The landing marker is projected onto this surface. */
  aimed?: boolean;
  /**
   * Which spotlights reach it. The lamp inside the machine is always the first one:
   * "all" is the inside, "front" the outside of the machine, "none" the snow and the forest.
   */
  lamps?: "all" | "front" | "none";
};

/** Where he would land: x, z, radius and strength, plus the colour of his grip. */
export const createAim = () => ({
  spot: { value: new Vector4(0, 0, 1, 0) },
  tint: { value: new Color("#46f08a") },
  turn: { value: 0 },
});
type Aim = ReturnType<typeof createAim>;

const AIM = /* glsl */ `
uniform vec4 aimSpot;
uniform vec3 aimTint;
uniform float aimTurn;
varying vec3 vWorld;
`;
/** House lights down, and a pool of light in the colour of his grip, ringed by four turning arcs. */
const AIM_LIGHT = /* glsl */ `{
  vec2 from = vWorld.xz - aimSpot.xy;
  float d = length(from) / aimSpot.z;
  float s = aimSpot.w;
  float up = smoothstep(0.25, 0.75, abs(normalize(cross(dFdx(vWorld), dFdy(vWorld))).y));
  float pool = 1.0 - smoothstep(0.72, 1.12, d);
  diffuseColor.rgb *= mix(1.0, mix(0.5, 1.0, exp(-0.16 * d * d)), s * (1.0 - pool));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (0.35 + aimTint * 1.3), pool * 0.62 * s);
  float a = atan(from.y, from.x) / 6.2831853 + aimTurn;
  float gap = smoothstep(0.1, 0.16, abs(fract(a * 4.0) - 0.5));
  float edge = min(fwidth(d) * 1.2, 0.2);
  float line = smoothstep(0.86 - edge, 0.86 + edge, d) * (1.0 - smoothstep(1.0 - edge, 1.0 + edge, d));
  aimGlow = aimTint * s * (line * up * mix(0.3, 1.0, gap) * 1.1 + pool * 0.1);
}`;
/** Three.js lights reach everything; this keeps a lamp to the things it should light. */
const onlyLamps = (which: "front" | "none") =>
  ShaderChunk.lights_fragment_begin.replace(
    "getSpotLightInfo( spotLight, geometryPosition, directLight );",
    `getSpotLightInfo( spotLight, geometryPosition, directLight );
    ${which === "none" ? "directLight.color = vec3(0.0); directLight.visible = false;" : "if (UNROLLED_LOOP_INDEX == 0) { directLight.color = vec3(0.0); directLight.visible = false; }"}`,
  );

function tactile<T extends MeshStandardMaterial>(material: T, options: Tactile, fine: boolean, aim: Aim): T {
  const { grain = 9, depth = 0.02, pattern = "", rest = false, aimed = false, lamps = "all" } = options;
  const g = typeof grain === "number" ? [grain, grain, grain] : grain;
  const bump = fine && depth > 0;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vRest;${rest ? "\nattribute vec3 rest;" : ""}${aimed ? "\nvarying vec3 vWorld;" : ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvRest = ${rest ? "rest" : "position"};`);
    if (aimed) {
      Object.assign(shader.uniforms, { aimSpot: aim.spot, aimTint: aim.tint, aimTurn: aim.turn });
      shader.vertexShader = shader.vertexShader.replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 aimed = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          aimed = instanceMatrix * aimed;
        #endif
        vWorld = (modelMatrix * aimed).xyz;`,
      );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${AIM}`)
        .replace("#include <map_fragment>", "#include <map_fragment>\nvec3 aimGlow = vec3(0.0);")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += aimGlow;");
    }
    if (lamps !== "all") shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_begin>", onlyLamps(lamps));
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${NOISE}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${pattern}\n${aimed ? AIM_LIGHT : ""}`)
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        ${
          bump
            ? `{
          vec3 q = vRest * vec3(${g.map((v) => v.toFixed(2)).join(",")});
          float w = max(max(fwidth(q.x), fwidth(q.y)), fwidth(q.z));
          float h = (lumps(q) + 0.5 * lumps(q * 2.3 + 7.0)) * ${depth.toFixed(4)} * (1.0 - smoothstep(0.35, 1.1, w));
          vec3 sx = dFdx(-vViewPosition);
          vec3 sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal);
          vec3 r2 = cross(normal, sx);
          float det = dot(sx, r1);
          normal = normalize(abs(det) * normal - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
        }`
            : ""
        }`,
      );
  };
  const key = `tactile:${g.join()}:${depth}:${rest}:${bump}:${aimed}:${lamps}:${pattern}`;
  material.customProgramCacheKey = () => key;
  return material;
}

function paint(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Fills a shape with a soft edge. Safari has no canvas blur, so the shape is drawn
 * out of sight and only its shadow lands on the canvas. Blur is in canvas pixels.
 */
export function fillSoft(ctx: CanvasRenderingContext2D, color: string, blur: number, trace: () => void) {
  const away = ctx.canvas.width * 2;
  const m = ctx.getTransform();
  ctx.save();
  ctx.setTransform(m.a, m.b, m.c, m.d, m.e - away, m.f);
  Object.assign(ctx, { shadowColor: color, shadowBlur: blur * 2, shadowOffsetX: away, fillStyle: "#000" });
  ctx.beginPath();
  trace();
  ctx.fill();
  ctx.restore();
}

/** Every material in the scene, shared by all parts and freed together. */
export type Studio = ReturnType<typeof createStudio>;

export function createStudio(fine: boolean, inside: Texture, outside: Texture) {
  const owned: (Material | Texture)[] = [];
  const aim = createAim();
  const own = <T extends Material | Texture>(thing: T) => {
    owned.push(thing);
    return thing;
  };

  type Look = Tactile & {
    color?: ColorRepresentation;
    rough?: number;
    metal?: number;
    coat?: number;
    fuzz?: ColorRepresentation;
    painted?: boolean;
    cold?: boolean;
    env?: number;
    glow?: ColorRepresentation;
    /** How sharp the top coat's reflections are. */
    polish?: number;
  };
  const make = (look: Look) => {
    const { color = "#fff", rough = 0.6, metal = 0, coat = 0, fuzz, painted = true, cold, env = 1, glow, polish = 0.18 } = look;
    const physical = fine && (coat > 0 || fuzz !== undefined);
    const base = {
      color,
      roughness: coat > 0 && !physical ? rough * 0.6 : rough,
      metalness: metal,
      vertexColors: painted,
      envMap: cold ? outside : inside,
      envMapIntensity: env,
    };
    const material = physical
      ? new MeshPhysicalMaterial({
          ...base,
          clearcoat: coat,
          clearcoatRoughness: polish,
          ...(fuzz !== undefined && { sheen: 0.32, sheenRoughness: 0.6, sheenColor: new Color(fuzz) }),
        })
      : new MeshStandardMaterial(base);
    if (glow !== undefined) material.emissive.set(glow);
    return own(tactile(material, { ...look, lamps: look.lamps ?? (cold ? "none" : "all") }, fine, aim));
  };

  const radial = own(
    paint(128, 128, (ctx) => {
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.25, "rgba(255,255,255,0.45)");
      g.addColorStop(0.6, "rgba(255,255,255,0.1)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
    }),
  );
  const puff = own(
    paint(128, 128, (ctx) => {
      for (const [x, y, r] of [[64, 60, 44], [40, 74, 30], [88, 76, 32], [58, 88, 30], [80, 46, 28]] as const) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, "rgba(255,255,255,0.95)");
        g.addColorStop(0.65, "rgba(255,255,255,0.6)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 128);
      }
    }),
  );
  const star = own(
    paint(128, 128, (ctx) => {
      ctx.translate(64, 64);
      ctx.fillStyle = "#fff";
      ctx.shadowColor = "#fff";
      ctx.shadowBlur = 10;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 ? 7 : 56;
        ctx.lineTo(Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r);
      }
      ctx.fill();
    }),
  );

  const glowing = (color: ColorRepresentation, strength: number, opacity = 1) => {
    const material = new MeshBasicMaterial({ color, toneMapped: true, transparent: opacity < 1, opacity });
    material.color.multiplyScalar(strength);
    return own(material);
  };
  /** Tinted air: covers what is behind it, so gold stays gold in front of green. */
  const haze = (map: Texture, color: ColorRepresentation, opacity: number) =>
    own(new MeshBasicMaterial({ map, color, opacity, transparent: true, depthWrite: false, fog: false }));
  const light = (map: Texture | null, color: ColorRepresentation, opacity = 1) =>
    own(
      new MeshBasicMaterial({
        map,
        color,
        opacity,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
        fog: false,
      }),
    );

  /** Clear glass: nothing but what it reflects, plus a faint painted sheen. */
  const glass = (sheen: Texture | null, strength: number, warm = false) => {
    const material = new MeshStandardMaterial({
      color: "#000", roughness: 0.06, metalness: 0,
      envMap: warm ? inside : outside, envMapIntensity: strength,
      emissive: sheen ? "#9fc0ff" : "#000", emissiveMap: sheen, emissiveIntensity: 0.16,
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: FrontSide, fog: false,
    });
    return own(tactile(material, { depth: 0, lamps: "none" }, false, aim));
  };

  return {
    aim,
    glass,
    make,
    own,
    paint: (w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => own(paint(w, h, draw)),
    glowing,
    haze,
    light,
    textures: { radial, puff, star },
    /** Soft modelling clay: skin, boots, toys. */
    clay: make({ rough: 0.62, grain: 7, depth: 0.018 }),
    /** Glossy toy paint over wood. */
    lacquer: make({ rough: 0.4, coat: 0.55, grain: [2.2, 9, 9], depth: 0.008, env: 0.55 }),
    fluff: make({ rough: 0.95, fuzz: "#fff3dc", grain: 11, depth: 0.05 }),
    gold: make({ color: "#ffc24a", rough: 0.24, metal: 1, painted: false, grain: 5, depth: 0.006, env: 1.25 }),
    /** The machine's own skin: glossy moulded plastic and satin metal, out in the moonlight. */
    plastic: make({ rough: 0.4, coat: 1, polish: 0.07, cold: true, lamps: "front", grain: 3, depth: 0.0015, env: 1 }),
    silver: make({ rough: 0.34, metal: 0.82, cold: true, lamps: "front", grain: [40, 1.5, 40], depth: 0.0012, env: 1.5 }),
    chrome: make({ rough: 0.14, metal: 1, cold: true, lamps: "front", depth: 0, env: 1.7 }),
    snow: make({ rough: 0.85, cold: true, grain: 5, depth: 0.03 }),
    coldClay: make({ rough: 0.7, cold: true, grain: 6, depth: 0.02 }),
    dispose() {
      for (const thing of owned) thing.dispose();
    },
  };
}
