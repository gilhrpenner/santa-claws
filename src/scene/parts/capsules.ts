import {
  Color,
  DoubleSide,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { partnerFor } from "../../partners";
import type { Studio } from "../kit/materials";
import { smooth } from "../kit/motion";
import { cardUV, partnerSheet } from "./cards";

const matrix = new Matrix4();
const q = new Quaternion();
const euler = new Euler();
const p = new Vector3();
const scale = new Vector3();
const dye = new Color();
const SEAM = 0.67;

/** The wordmark is printed in the dome's local coordinates, under its clear coat.
 * The two halves share an opaque depth pass, so even a full heap sorts correctly. */
function enamel(studio: Studio) {
  return studio.own(
    new ShaderMaterial({
      side: DoubleSide,
      uniforms: { sheet: { value: partnerSheet(studio) } },
      vertexShader: /* glsl */ `
      attribute vec4 tile;
      varying vec3 eye, norm, tint, local;
      varying vec4 decal;
      void main() {
        vec4 point = modelViewMatrix * instanceMatrix * vec4(position, 1.);
        norm = mat3(modelViewMatrix) * mat3(instanceMatrix) * normal;
        eye = -point.xyz;
        tint = instanceColor;
        local = normal;
        decal = tile;
        gl_Position = projectionMatrix * point;
      }
    `,
      fragmentShader: /* glsl */ `
      uniform sampler2D sheet;
      varying vec3 eye, norm, tint, local;
      varying vec4 decal;
      // Rounded rectangular softbox reflected in the convex surface.
      float lamp(vec3 ray, vec3 axis, vec2 size) {
        vec3 right = normalize(cross(vec3(0.,1.,0.),axis));
        vec3 up = cross(axis,right);
        vec2 xy = vec2(dot(ray,right),dot(ray,up));
        vec2 d = abs(xy) - size;
        float dist = length(max(d,0.)) + min(max(d.x,d.y),0.);
        float aa = max(fwidth(dist)*.55,.018);
        return (1.-smoothstep(-aa,aa,dist))*step(0.,dot(axis,ray));
      }
      void main() {
        vec3 n = normalize(norm);
        vec3 v = normalize(eye);
        vec3 shell = normalize(local);
        float grazing = 1.-abs(dot(n,v));
        float edge = pow(max(0.,grazing),3.5);
        vec3 colour = tint * .22;
        if (gl_FrontFacing) {
          vec3 ray = reflect(-v,n);
          float key = lamp(ray,normalize(vec3(-.53,.75,-.24)),vec2(.4,.08));
          float strip = lamp(ray,normalize(vec3(.8,.34,-.5)),vec2(.045,.3));
          float bounce = lamp(ray,normalize(vec3(-.24,-.8,-.55)),vec2(.48,.035));
          float pin = pow(max(dot(ray,normalize(vec3(-.85,.53,.07))),0.),150.);
          float gloss = key*.86 + strip*.63 + bounce*.46 + pin;
          float top = smoothstep(-.83,.92,n.y);
          float band = smoothstep(.3,.42,grazing)*(1.-smoothstep(.42,.68,grazing));
          colour = tint * (.29 + top*.95) * (1.-.35*band);
          colour += vec3(.045,.055,.085) * top*top;
          colour += tint * .32 * smoothstep(.4,.78,grazing);
          // Undo the seam's pitch before projecting onto the curved face. The
          // lower half has no decal, just a deeper shade of the same enamel.
          if (decal.z > 0.) {
            vec2 face = mat2(${Math.cos(SEAM)}, ${Math.sin(SEAM)}, -${Math.sin(SEAM)}, ${Math.cos(SEAM)}) * shell.yz;
            vec2 uv = vec2(shell.x,face.x) / vec2(1.79,.895) + .5;
            vec4 ink = texture2D(sheet, decal.xy + clamp(uv,.01,.99)*decal.zw, -.45);
            float coverage = ink.a * step(0.,face.y);
            colour = mix(colour, ink.rgb * 1.55, coverage);
            gloss *= 1.-.85*coverage;
          } else {
            colour *= .67;
          }
          vec3 shine = mix(vec3(.67,.86,1.),vec3(1.,.96,.79),key+pin);
          colour = mix(colour,shine,clamp(edge*.88 + gloss,0.,1.));
          colour = (colour+shine*gloss*.7) * mix(.4,1.,smoothstep(-.98,-.39,n.y));
        }
        gl_FragColor = vec4(colour,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    }),
  );
}

/** Two enamel halves with rolled gold lips. The artwork travels with the lid. */
export class Capsules extends Group {
  private shell: InstancedMesh;
  private lip: InstancedMesh;
  private tiles: InstancedBufferAttribute;

  constructor(studio: Studio, partners: number[], segments: number) {
    super();
    const dome = new SphereGeometry(1, segments, segments / 4, 0, Math.PI * 2, 0, Math.PI / 2);
    this.tiles = new InstancedBufferAttribute(new Float32Array(partners.length * 2 * 4), 4);
    dome.setAttribute("tile", this.tiles);
    this.shell = new InstancedMesh(dome, enamel(studio), partners.length * 2);
    partners.forEach((slot, index) => this.setPartner(index, slot));
    this.lip = new InstancedMesh(
      new TorusGeometry(0.991, 0.022, 6, segments).rotateX(Math.PI / 2).translate(0, 0.023, 0),
      studio.gold,
      partners.length * 2,
    );
    this.lip.instanceMatrix = this.shell.instanceMatrix;
    this.lip.receiveShadow = true;
    for (const mesh of [this.shell, this.lip]) {
      mesh.frustumCulled = false;
      this.add(mesh);
    }
  }

  set count(count: number) {
    this.shell.count = this.lip.count = count * 2;
  }

  setPartner(index: number, slot: number) {
    const { u, v, w, h } = cardUV(slot);
    this.tiles.setXYZW(2 * index, u, v, w, h);
    this.tiles.needsUpdate = true;
    dye.set(partnerFor(slot).color);
    this.shell.setColorAt(2 * index, dye);
    this.shell.setColorAt(2 * index + 1, dye);
    this.shell.instanceColor!.needsUpdate = true;
  }

  set(index: number, at: Vector3, turn: Quaternion, radius: number, open = 0) {
    // The dome springs up to the left, the base tips away to the right.
    const split = smooth(0, 1.97, open);
    const size = radius * (1 - smooth(1.4, 3, open));
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? 1 : -1;
      q.setFromEuler(euler.set(SEAM - sign * split * 0.93, 0, i * Math.PI + sign * split * 0.68)).premultiply(turn);
      p.set(-sign * split * 1.86, sign * split * 1.45 - split ** 3, -1.45 * split).multiplyScalar(radius);
      p.applyQuaternion(turn).add(at);
      this.shell.setMatrixAt(2 * index + i, matrix.compose(p, q, scale.setScalar(size)));
    }
  }

  refresh() {
    this.shell.instanceMatrix.needsUpdate = true;
  }
}
