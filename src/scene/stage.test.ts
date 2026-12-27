import { Quaternion, Vector3 } from "three";
import { describe, expect, test } from "vitest";
import { CHUTE, SLOTS, type Direction, type SceneState } from "../../shared/contract";
import { Puppeteer, type Script } from "./demo/puppeteer";
import { idleState } from "./idle";
import { DOORSTEP, GROUND, INNER_X, INNER_Z, layoutFor, mound, pileHeight, PRESENT, Stage } from "./stage";

const FRAME = 1 / 60;

function run(script: Script, seconds: number, tall: number, look: (stage: Stage, state: SceneState) => void) {
  const puppeteer = new Puppeteer();
  puppeteer.play(script);
  const stage = new Stage();
  stage.layout = layoutFor(tall);
  for (let t = 0; t < seconds; t += FRAME) {
    puppeteer.step(FRAME);
    stage.update(puppeteer.state, FRAME);
    look(stage, puppeteer.state);
    stage.bursts.length = 0;
  }
  return stage;
}

const aiming = (more: Partial<SceneState>): SceneState => ({ ...structuredClone(idleState), phase: "aiming", ...more });

describe.each([["wide window", 0], ["tall phone", 1]])("on a %s", (_, tall) => {
  test("Santa stays inside the glass, under the rail and out of the pile for a whole show", () => {
    const layout = layoutFor(tall);
    run("show", 60, tall, ({ santa, phase }) => {
      const { x, y, z } = santa.at;
      expect(Math.abs(x)).toBeLessThan(INNER_X - layout.size);
      expect(Math.abs(z)).toBeLessThan(INNER_Z - layout.size);
      expect(y, phase).toBeLessThan(layout.railY - 3 * layout.size);
      // The top of his head when he is head down, his boots when he is not.
      const reach = santa.dive > 0.5 ? 2.6 : 2.35;
      expect(y - reach * layout.size * Math.abs(Math.cos(santa.dive * Math.PI)), phase).toBeGreaterThan(mound(x, z) + 0.2);
      for (const n of [x, y, z, ...santa.body.toArray()]) expect(Number.isFinite(n)).toBe(true);
    });
  });

  test("a wild swing squashes him against each wall instead of going through it", () => {
    for (const [landingX, landingZ] of [[12, 0], [-12, 0], [0, 9], [0, -9]] as const) {
      const stage = new Stage();
      stage.layout = layoutFor(tall);
      for (let i = 0; i < 60; i++) stage.update(aiming({ landingX, landingZ }), FRAME);
      expect(stage.santa.press).toBeGreaterThan(0.9);
      expect(Math.sign(stage.santa.pressX)).toBe(Math.sign(landingX));
      expect(Math.sign(stage.santa.pressZ)).toBe(Math.sign(landingZ));
      expect(Math.abs(stage.santa.at.x)).toBeLessThan(INNER_X - 1);
      expect(Math.abs(stage.santa.at.z)).toBeLessThan(INNER_Z - 1);
    }
  });

  test("he dives head first with his face to the player, and comes up with the present", () => {
    const up = new Vector3();
    const face = new Vector3();
    let grabbed = false;
    run("play", 16, tall, ({ phase, progress, santa, slots, hold, layout }) => {
      up.set(0, 1, 0).applyQuaternion(santa.body);
      face.set(0, 0, 1).applyQuaternion(santa.body);
      if (phase === "grabbing") {
        expect(up.y).toBeLessThan(-0.95);
        expect(face.z).toBeGreaterThan(0.9);
      }
      const held = slots.find((slot) => slot.held > 0.9);
      if (phase === "carrying") {
        grabbed = true;
        expect(up.y).toBeGreaterThan(0.85);
        expect(held?.at.distanceTo(hold)).toBeLessThan(0.05);
        expect(held!.at.y).toBeGreaterThan(layout.hangY - 2);
      }
      if (phase === "lifting" && progress > 0.05) expect(held).toBeDefined();
    });
    expect(grabbed).toBe(true);
  });
});

test("a dropped present goes down the chute and out of the prize door", () => {
  let last = new Vector3();
  let opened = 0;
  let deepest = 9;
  run("play", 11.55, 0, ({ phase, slots, flap }) => {
    if (phase !== "dropping") return;
    last = slots[12]!.at.clone();
    opened = Math.max(opened, flap);
    // While it is under the floor and behind the front wall, it is in the shaft.
    if (last.y < -0.5 && last.z < INNER_Z) expect(Math.abs(last.x - CHUTE.x)).toBeLessThan(0.3);
    deepest = Math.min(deepest, last.y);
  });
  expect(opened).toBeGreaterThan(0.9);
  expect(deepest).toBeGreaterThan(GROUND);
  expect(last.x).toBeCloseTo(DOORSTEP.x, 1);
  expect(last.z).toBeGreaterThan(INNER_Z + 2);
});

test("a present that slips from his arms ends up back where it was", () => {
  const stage = new Stage();
  const slots = SLOTS.map((slot, i) => ({ ...slot, filled: i !== 4 }));
  const at = { slots, targetSlot: 4, trolleyX: 1, trolleyZ: 1, landingX: 1, landingZ: 1 };
  for (let i = 0; i <= 60; i++) stage.update(aiming({ ...at, phase: "carrying", progress: i / 60, holding: true }), FRAME);
  expect(stage.slots[4]!.held).toBeGreaterThan(0.9);
  for (let i = 0; i <= 90; i++) stage.update(aiming({ ...at, phase: "slipped", progress: Math.min(1, i / 80) }), FRAME);
  const slot = stage.slots[4]!;
  expect(slot.at.x).toBeCloseTo(3.4, 1);
  expect(slot.at.z).toBeCloseTo(-2.1, 1);
  expect(slot.at.y - PRESENT[slot.tier][1] / 2).toBeCloseTo(mound(3.4, -2.1) + 0.36, 1);
  // Upright again, whatever it did on the way.
  const up = new Vector3(0, 1, 0).applyQuaternion(slot.turn);
  expect(up.y).toBeGreaterThan(0.99);
});

test("a plunge that catches nothing comes up empty-handed", () => {
  const stage = new Stage();
  for (const phase of ["plunging", "grabbing", "lifting"] as const)
    for (let i = 0; i <= 40; i++) {
      stage.update(aiming({ phase, progress: i / 40, landingX: 0.85, landingZ: -1 }), FRAME);
      expect(stage.carry).toBe("nothing");
      expect(stage.slots.every((slot) => slot.held === 0)).toBe(true);
      expect(stage.santa.at.y).toBeGreaterThan(pileHeight(0.85, -1));
    }
});

test("the elf hangs on the far side of his own shove, inside the machine", () => {
  const sides: Record<Direction, (stage: Stage) => number> = {
    left: ({ elf, santa }) => elf.at.x - santa.at.x,
    right: ({ elf, santa }) => santa.at.x - elf.at.x,
    forward: ({ elf, santa }) => elf.at.z - santa.at.z,
    back: ({ elf, santa }) => santa.at.z - elf.at.z,
  };
  for (const dir of ["left", "right", "forward", "back"] as const) {
    const stage = new Stage();
    let shoved = false;
    for (let i = 0; i < 80; i++) {
      stage.update(aiming({ elf: { visible: true, windup: Math.min(1, i / 60), dir } }), FRAME);
      shoved ||= stage.elf.shove > 0;
    }
    expect(shoved).toBe(true);
    expect(sides[dir](stage), dir).toBeGreaterThan(1);
    expect(Math.abs(stage.elf.at.x)).toBeLessThan(INNER_X);
    expect(Math.abs(stage.elf.at.z)).toBeLessThan(INNER_Z);
  }
});

test("a missing pilot, no prize and a phase change mid-air are all harmless", () => {
  const stage = new Stage();
  const phases = ["unwrapping", "carrying", "coal", "snatched", "dropping", "slipped", "deciding", "risking", "grabbing", "attract"] as const;
  for (const phase of phases)
    for (let i = 0; i < 20; i++) {
      stage.update(aiming({ phase, players: [], progress: i / 19, targetSlot: i % 2 ? 3 : null, holding: i % 3 === 0 }), i === 5 ? 3 : FRAME);
      for (const slot of stage.slots) for (const n of [...slot.at.toArray(), ...new Quaternion().copy(slot.turn).toArray()]) expect(Number.isFinite(n)).toBe(true);
      expect(Number.isFinite(stage.santa.at.length() + stage.hold.length() + stage.toy.at.length() + stage.jackpot.at.length())).toBe(true);
      expect(Math.abs(stage.santa.at.x)).toBeLessThan(INNER_X);
    }
});
