import { Group, Mesh, type MeshStandardMaterial, type Texture } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Studio } from "../kit/materials";
import { openModel } from "../model";
import { HARNESS, MODEL, type Stage } from "../stage";
import { SantaRig } from "./santaRig";

/** The supplied model owns its materials and embedded contact map. The environment
 * is borrowed from the cabinet studio, which outlives every part of the scene. */
function release(scene: Group) {
  const textures = new Set<Texture>();
  const materials = new Set<MeshStandardMaterial>();
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.geometry.dispose();
    materials.add(object.material);
    if (object.material.map) textures.add(object.material.map);
  });
  for (const material of materials) material.dispose();
  for (const texture of textures) {
    texture.dispose();
    if (typeof ImageBitmap !== "undefined" && texture.image instanceof ImageBitmap) texture.image.close();
  }
}

export class Santa {
  readonly root = new Group();
  ready = false;
  failed = false;
  private model = openModel("Santa");
  private rig?: SantaRig;
  private disposed = false;

  constructor(studio: Studio, fine: boolean) {
    this.model.bytes.then((bytes) => new GLTFLoader().parseAsync(bytes, "")).then(({ scene }) => {
      if (this.disposed) return release(scene);
      this.root.add(scene);
      scene.position.y = -HARNESS;
      scene.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        object.castShadow = object.receiveShadow = true;
        const material: MeshStandardMaterial = object.material;
        material.envMap = studio.clay.envMap;
        material.envMapIntensity = 0.88;
        if (material.map) material.map.anisotropy = fine ? 4 : 1;
      });
      this.rig = new SantaRig(scene);
      this.ready = true;
    }).catch(() => {
      if (!this.disposed) this.failed = true;
    });
  }

  get downloaded() {
    return this.model.share;
  }

  update(stage: Stage) {
    const { santa, layout } = stage;
    this.root.position.copy(santa.at);
    this.root.quaternion.copy(santa.body);
    this.root.scale.setScalar(MODEL * layout.size);
    this.rig?.update(stage);
  }

  dispose() {
    this.disposed = true;
    release(this.root);
  }
}
