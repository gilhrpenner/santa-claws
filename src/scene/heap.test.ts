import { PerspectiveCamera, Vector3 } from "three";
import { expect, test } from "vitest";
import { SLOTS, type SceneState } from "../../shared/contract";
import { Camera } from "./camera";
import { pileFor } from "../../shared/pile";
import { idleState } from "./idle";
import { Stage, layoutFor } from "./stage";
import { view } from "./view";

test("the packed shells are separate, including at the peaks and the chute", () => {
  const { spheres: balls, seats } = pileFor();
  for (const [i, a] of balls.entries()) {
    for (const b of balls.slice(i + 1)) {
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThanOrEqual(a.r + b.r - 1e-6);
    }
  }
  const row = seats.slice(5, 10).map((b) => b.y);
  expect(Math.max(...row) - Math.min(...row)).toBeGreaterThan(1.2);
});

const tilt = (stage: Stage) => new Vector3(0, 1, 0).applyQuaternion(stage.santa.body).y;
function drop(slot: number, tall: number, clear = false) {
  const { x, z } = SLOTS[slot];
  const stage = new Stage();
  stage.layout = layoutFor(tall);
  const state: SceneState = {
    ...structuredClone(idleState),
    targetSlot: slot,
    trolleyX: x,
    trolleyZ: z,
    landingX: x,
    landingZ: z,
    phase: "plunging",
  };
  if (clear)
    state.slots.forEach((s, i) => {
      s.filled = i === slot;
    });
  for (let i = 0; i <= 42; i++) {
    stage.update({ ...state, progress: i / 42 }, 1 / 60);
    if (i < 22) expect(tilt(stage)).toBeCloseTo(0, 5);
  }
  for (let i = 0; i <= 30; i++) {
    stage.update({ ...state, phase: "grabbing", progress: i / 30 }, 1 / 60);
    expect(stage.hold.distanceTo(stage.slots[slot].at)).toBeLessThan(0.01);
  }
  return { stage, state };
}

test.each([0, 1])("the higher end rises and the opposite end tips down on layout %i", (tall) => {
  const front = drop(5, tall);
  const back = drop(10, tall);
  expect(tilt(front.stage)).toBeGreaterThan(0.09);
  expect(tilt(back.stage)).toBeLessThan(-0.09);
  expect(tilt(drop(10, tall, true).stage)).toBeCloseTo(0, 2);
  for (const { stage, state } of [front, back]) {
    expect(stage.contact.moving).toBe(true);
    for (let i = 0; i <= 48; i++) {
      stage.update({ ...state, phase: "lifting", progress: i / 48, holding: true }, 1 / 60);
      expect(stage.hold.distanceTo(stage.slots[state.targetSlot!].at)).toBeLessThan(0.01);
    }
    expect(tilt(stage)).toBeCloseTo(0, 2);
    for (let i = 0; i < 60; i++) stage.update({ ...state, phase: "carrying", holding: true }, 1 / 60);
    expect(stage.contact.moving).toBe(false);
  }
});

test("camera zoom magnifies the playfield and temporarily clears the prize reveal", () => {
  const stage = new Stage();
  const camera = new PerspectiveCamera();
  const lens = new Camera();
  const update = (phase: SceneState["phase"]) => {
    for (let i = 0; i < 100; i++) {
      stage.update({ ...idleState, phase, progress: 1 }, 1 / 60);
      lens.update(camera, stage.layout, stage, 1.6);
    }
    return camera.projectionMatrix.elements[5];
  };
  const before = update("aiming");
  try {
    view.zoom = 1.7;
    expect(update("aiming") / before).toBeCloseTo(1.7, 1);
    expect(update("deciding") / before).toBeCloseTo(1, 1);
    expect(update("aiming") / before).toBeCloseTo(1.7, 1);
  } finally {
    view.zoom = 1;
  }
});

test("orbit changes the viewing angle and yields to the prize card", () => {
  const stage = new Stage();
  const camera = new PerspectiveCamera();
  const lens = new Camera();
  function frame(phase: SceneState["phase"]) {
    for (let i = 0; i < 90; i++) {
      stage.update({ ...idleState, phase, progress: 1 }, 1 / 60);
      lens.update(camera, stage.layout, stage, 1.6);
    }
    return camera.position.clone();
  }
  const initial = frame("aiming");
  try {
    view.yaw = 1;
    view.elevation = 0.15;
    const side = frame("aiming");
    expect(side.x).toBeGreaterThan(10);
    expect(side.y).toBeGreaterThan(initial.y + 2);
    expect(frame("deciding").distanceTo(initial)).toBeLessThan(1);
    expect(frame("aiming").distanceTo(side)).toBeLessThan(1);
  } finally {
    view.yaw = view.elevation = 0;
  }
});
