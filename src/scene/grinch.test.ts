import { readFile } from "node:fs/promises";
import { Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { expect, test } from "vitest";
import { GrinchRig } from "./parts/grinch";

test("the supplied rig reaches toward Santa from both sides without accumulating rotations", async () => {
  const data = await readFile("public/Grinch.glb");
  const { scene } = await new GLTFLoader().parseAsync(new Uint8Array(data).buffer, "");
  const rig = new GrinchRig(scene);
  for (const side of [-1, 1]) {
    scene.rotation.y = side * 0.7;
    const hand = scene.getObjectByName(side > 0 ? "Middle2L" : "Middle2R")!;
    const target = new Vector3(side, 0, 0);
    const reach = () => hand.getWorldPosition(new Vector3()).dot(target);
    rig.pose(1, side, 1, 0, target);
    const rest = reach();
    rig.pose(1, side, 0, 1, target);
    expect(reach()).toBeGreaterThan(rest + 0.25);
    for (let i = 0; i < 30; i++) rig.pose(i / 30, side, 0.3, 0.4, target);
    rig.pose(1, side, 1, 0, target);
    expect(reach()).toBeCloseTo(rest, 6);
  }
});
