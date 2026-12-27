import { readFile } from "node:fs/promises";
import { Box3, Group, Mesh, Quaternion, Texture, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, test } from "vitest";
import { CHUTE, SLOTS, type Direction, type SceneState } from "../../shared/contract";
import { FLIGHT_MS } from "../../shared/timing";
import { Puppeteer, type Script } from "./demo/puppeteer";
import { idleState } from "./idle";
import { SantaRig } from "./parts/santaRig";
import { BED_Y, GUARD } from "../../shared/heap";
import { DOORSTEP, GROUND, HARNESS, INNER_X, INNER_Z, layoutFor, MODEL, REACH, Stage } from "./stage";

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
      const scale = MODEL * layout.size;
      const boot = new Vector3(0, -HARNESS * scale, 0).applyQuaternion(santa.body).add(santa.at);
      const crown = new Vector3(0, 0.75 * scale, 0).applyQuaternion(santa.body).add(santa.at);
      expect(Math.max(crown.y, boot.y, y + 0.32 * scale), phase).toBeLessThan(layout.railY - 0.4);
      expect(Math.min(boot.y, y - 0.31 * scale), phase).toBeGreaterThan(BED_Y + 0.2);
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

  test("he pitches forward once, reaches into the pile and levels out during the lift", () => {
    const up = new Vector3();
    const chest = new Vector3();
    let grabbed = false;
    let tilting = false;
    run("play", 16, tall, ({ phase, since, progress, santa, slots, hold, layout, grip }) => {
      up.set(0, 1, 0).applyQuaternion(santa.body);
      chest.set(0, 0, 1).applyQuaternion(santa.body);
      if (phase === "attract") expect(up.y).toBeGreaterThan(0.98);
      else if (phase === "aiming" && since < 0.5) tilting ||= up.y > 0.15 && up.y < 0.85;
      else if (phase === "plunging" || phase === "grabbing" || phase === "lifting") {
        // A neighbouring ball may prop up one end of the harness. The hands
        // stay on the shell while the torso pivots, then level out on ascent.
        expect(chest.y, phase).toBeLessThan(-0.89);
        if (phase === "lifting" && progress > 0.7) expect(chest.y).toBeCloseTo(-1);
      } else expect(Math.abs(up.y), phase).toBeLessThan(0.35);
      if (phase === "grabbing") {
        expect(hold.distanceTo(slots[12]!.at)).toBeLessThan(0.01);
        if (progress > 0.7) expect(grip).toBe(1);
      }
      if (phase === "lifting" || phase === "carrying") {
        grabbed = true;
        const held = slots.find((slot) => slot.held > 0.9);
        expect(held?.at.distanceTo(hold)).toBeLessThan(0.01);
        if (phase === "carrying" || progress > 0.5)
          expect(santa.at.distanceTo(hold)).toBeCloseTo(REACH * MODEL * layout.size);
        else expect(santa.at.distanceTo(hold)).toBeLessThanOrEqual(REACH * MODEL * layout.size + 0.561);
        expect(grip).toBe(1);
      }
    });
    expect(tilting && grabbed).toBe(true);
  });
});

test("steering over a capsule never marks it by moving or deforming it", () => {
  const stage = new Stage();
  const state = aiming({ landingX: 0, landingZ: 0, grip: 0.9 });
  const rest = stage.slots[7].at.clone();
  for (let i = 0; i < 60; ++i) {
    stage.update(state, FRAME);
    expect(stage.slots[7].at).toEqual(rest);
    expect(stage.slots[7].squash).toBe(0);
  }
});

async function loadRig() {
  const glb = await readFile(new URL("../../public/Santa.glb", import.meta.url));
  // Use the actual GLB vertex buffers. The contact test needs no browser image decoder.
  const loader = new GLTFLoader().register(() => ({ name: "EXT_texture_webp", loadTexture: async () => new Texture() }));
  const { scene } = await loader.parseAsync(new Uint8Array(glb).buffer, "");
  return { scene, rig: new SantaRig(scene) };
}

test("both gloves close around each shell while the pom stays clear, even at the wall", async () => {
  const { scene, rig } = await loadRig();
  const hand = scene.getObjectByName("Winter_fleece") as Mesh;
  const beard = scene.getObjectByName("Snow_white") as Mesh;
  const center = new Vector3();
  const p = new Vector3();
  const distance = (mesh: Mesh, from: number, to: number) => {
    let closest = Infinity;
    for (let i = from; i < to; ++i) {
      p.fromBufferAttribute(mesh.geometry.getAttribute("position"), i).applyMatrix4(mesh.matrixWorld);
      closest = Math.min(closest, p.distanceTo(center));
    }
    return closest;
  };

  for (const tall of [0, 1]) {
    for (const targetSlot of [7, 9, 12, null]) {
      const stage = new Stage();
      stage.layout = layoutFor(tall);
      const { x, z } = targetSlot === null ? { x: 4, z: 0 } : SLOTS[targetSlot];
      const state = aiming({ targetSlot, trolleyX: x, trolleyZ: z, landingX: x, landingZ: z, jackpotX: 4 });
      if (targetSlot === null) {
        for (let i = 0; i < 100; ++i) stage.update({ ...state, phase: "risking" }, FRAME);
      }
      for (const progress of [0, 0.2, 0.35, 0.5, 0.62, 1]) {
        stage.update({ ...state, phase: "grabbing", progress }, FRAME);
        rig.update(stage);
        scene.updateMatrixWorld(true);
        const ball = targetSlot === null ? stage.jackpot : stage.slots[targetSlot];
        expect(stage.hold.distanceTo(ball.at)).toBeLessThan(0.01);
        center.set(0, HARNESS, REACH).add(stage.reachOffset);
        // These are the two glove islands in the coat trim, and the pom in the beard mesh.
        const shell = stage.pile.seats[targetSlot ?? stage.jackpotSlot].r;
        expect(stage.radius * MODEL * stage.layout.size).toBeCloseTo(shell);
        expect(distance(beard, 1792, 2032) - stage.radius).toBeGreaterThan(0.15);
        const contacts = [distance(hand, 2196, 3262), distance(hand, 3262, 4328)];
        for (const d of contacts) {
          expect(d - stage.radius).toBeGreaterThan(-0.008);
          if (!progress) expect(d - stage.radius).toBeGreaterThan(0.05);
          if (stage.grip === 1) expect(Math.abs(d - stage.radius)).toBeLessThan(0.008);
        }
      }
    }
  }
});

test("the lift glints once at each mitten, only when a shell takes the load", () => {
  for (const holding of [true, false]) {
    const stage = new Stage();
    const state = aiming({ targetSlot: holding ? 7 : null, phase: "grabbing", progress: 1 });
    stage.update(state, FRAME);
    stage.bursts.length = 0;
    const lift = { ...state, phase: "lifting", holding, progress: 0 } as const;
    stage.update(lift, FRAME);
    const glints = stage.bursts.filter(({ kind }) => kind === "sparkle");
    expect(glints).toHaveLength(holding ? 2 : 0);
    if (holding) {
      const diameter = 2 * stage.pile.seats[7].r;
      expect(glints[0].at.distanceTo(glints[1].at)).toBeCloseTo(diameter);
      for (const { at } of glints) expect(at.distanceTo(stage.slots[7].at)).toBeCloseTo(diameter / 2);
    }
    stage.bursts.length = 0;
    stage.update({ ...lift, progress: 0.1 }, FRAME);
    expect(stage.bursts.some(({ kind }) => kind === "sparkle")).toBe(false);
  }
});

test("the posed mesh tucks its boots and clears the glass at the corners", async () => {
  const { scene, rig } = await loadRig();
  const root = new Group();
  root.add(scene);
  scene.position.y = -HARNESS;
  for (const tall of [0, 1]) {
    const stage = new Stage();
    stage.layout = layoutFor(tall);
    for (const x of [-4.5, 4.5]) {
      for (const z of [-3, 3]) {
        const state = aiming({ trolleyX: x, trolleyZ: z, landingX: x, landingZ: z });
        for (let i = 0; i < 80; ++i) stage.update(state, FRAME);
        rig.update(stage);
        root.position.copy(stage.santa.at);
        root.quaternion.copy(stage.santa.body);
        root.scale.setScalar(stage.layout.size * MODEL);
        const { min, max } = new Box3().setFromObject(root, true);
        expect(Math.max(-min.x, max.x)).toBeLessThan(INNER_X);
        expect(Math.max(-min.z, max.z)).toBeLessThan(INNER_Z);
        expect(max.y).toBeLessThan(stage.layout.railY - 0.4);
      }
    }
  }
});

test("a dropped present goes down the chute and out of the prize door", () => {
  let last = new Vector3();
  let opened = 0;
  let deepest = 9;
  run("play", 5.2 + FLIGHT_MS / 1000 - 0.05, 0, ({ phase, slots, flap }) => {
    if (phase !== "dropping") return;
    last = slots[12]!.at.clone();
    opened = Math.max(opened, flap);
    // While it is under the floor and behind the front wall, it is in the shaft.
    if (last.y < -0.5 && last.z < INNER_Z) expect(Math.abs(last.x - CHUTE.x)).toBeLessThan(0.3);
    // It is over the opening before it reaches the rim of the chimney.
    if (last.y < GUARD.height + 1 && last.y > 0) {
      expect(Math.abs(last.x - CHUTE.x)).toBeLessThan(0.3);
      expect(Math.abs(last.z - CHUTE.z)).toBeLessThan(0.3);
    }
    deepest = Math.min(deepest, last.y);
  });
  expect(opened).toBeGreaterThan(0.9);
  expect(deepest).toBeGreaterThan(GROUND);
  expect(last.x).toBeCloseTo(DOORSTEP.x, 1);
  expect(last.z).toBeGreaterThan(INNER_Z + 2);
});

test("a jackpot follows the grip, then rolls out even when the game clears holding at release", () => {
  const stage = new Stage();
  const state = aiming({ jackpotX: 4, trolleyX: 4, landingX: 4 });
  for (let i = 0; i < 100; ++i) stage.update({ ...state, phase: "risking" }, FRAME);
  stage.update({ ...state, phase: "grabbing", progress: 1 }, FRAME);
  for (let i = 0; i <= 48; ++i) {
    stage.update({ ...state, phase: "lifting", progress: i / 48, holding: true }, FRAME);
    expect(stage.jackpot.at.distanceTo(stage.hold)).toBeLessThan(0.01);
  }
  const chute = { ...state, trolleyX: CHUTE.x, trolleyZ: CHUTE.z };
  for (let i = 0; i <= 72; ++i) {
    stage.update({ ...chute, phase: "carrying", progress: i / 72, holding: true }, FRAME);
  }
  for (let i = 0; i <= 66; ++i) {
    stage.update({ ...chute, phase: "dropping", progress: i / 66, holding: false }, FRAME);
  }
  expect(stage.grip).toBe(0);
  expect(stage.jackpot.at.x).toBeCloseTo(DOORSTEP.x);
  expect(stage.jackpot.at.z).toBeCloseTo(DOORSTEP.z);
});

test.each([3, 7])("the ball caught from slot %i keeps its logo and size through the jackpot round", (slot) => {
  const stage = new Stage();
  const seed = 42;
  const slots = SLOTS.map(({ tier }) => ({ tier, filled: false }));
  const state = aiming({ pile: seed, slots, jackpotSlot: slot, jackpotX: 1, trolleyX: 1, landingX: 1 });
  stage.update({ ...state, phase: "deciding", targetSlot: slot }, FRAME);
  const partner = stage.partners[slot];
  for (const phase of ["risking", "plunging", "grabbing", "lifting", "carrying", "dropping", "unwrapping"] as const) {
    for (let i = 0; i < 60; i++) stage.update({ ...state, phase, progress: i / 60, holding: phase === "lifting" || phase === "carrying" }, FRAME);
    expect(stage.jackpotSlot).toBe(slot);
    expect(stage.partners[stage.jackpotSlot]).toBe(partner);
    expect(stage.jackpotRadius).toBe(stage.pile.seats[slot]!.r);
    if (phase === "grabbing") expect(stage.radius * MODEL * stage.layout.size).toBeCloseTo(stage.pile.seats[slot]!.r);
  }
  // The next turn has caught nothing yet. The old ball must fade out unchanged.
  stage.update(aiming({ pile: seed, jackpotSlot: null }), FRAME);
  expect(stage.jackpotSlot).toBe(slot);
});

test("a present that slips from his arms ends up back where it was", () => {
  const stage = new Stage();
  const rest = stage.slots[4]!.at.clone();
  const slots = SLOTS.map((slot, i) => ({ ...slot, filled: i !== 4 }));
  const at = { slots, targetSlot: 4, trolleyX: 1, trolleyZ: 1, landingX: 1, landingZ: 1 };
  for (let i = 0; i <= 60; i++) stage.update(aiming({ ...at, phase: "carrying", progress: i / 60, holding: true }), FRAME);
  expect(stage.slots[4]!.held).toBeGreaterThan(0.9);
  for (let i = 0; i <= 90; i++) stage.update(aiming({ ...at, phase: "slipped", progress: Math.min(1, i / 80) }), FRAME);
  const slot = stage.slots[4]!;
  expect(slot.at.x).toBeCloseTo(3.4, 1);
  expect(slot.at.z).toBeCloseTo(-2.1, 1);
  expect(slot.at.y).toBeCloseTo(rest.y, 1);
  // Upright again, whatever it did on the way.
  const up = new Vector3(0, 1, 0).applyQuaternion(slot.turn);
  expect(up.y).toBeGreaterThan(0.99);
  // The next turn publishes the slot as occupied again. The ball already landed.
  const landed = slot.at.clone();
  stage.bursts.length = 0;
  for (let frame = 0; frame < 90; frame++) {
    stage.update(aiming({}), FRAME);
    expect(slot.shown).toBe(true);
    expect(slot.at.distanceTo(landed)).toBeLessThan(0.001);
  }
  expect(stage.bursts.some(b => b.kind === "sparkle")).toBe(false);
});

test("a genuinely emptied slot still refills from above", () => {
  const stage = new Stage();
  const slots = SLOTS.map((slot, i) => ({ ...slot, filled: i !== 4 }));
  stage.update(aiming({slots}), FRAME);
  stage.update(aiming({}), FRAME);
  expect(stage.slots[4]!.at.y).toBeGreaterThan(stage.pile.seats[4]!.y + 5);
  expect(stage.bursts.some(b => b.kind === "sparkle")).toBe(true);
});

test("a plunge that catches nothing comes up empty-handed", () => {
  const stage = new Stage();
  for (const phase of ["plunging", "grabbing", "lifting"] as const)
    for (let i = 0; i <= 40; i++) {
      stage.update(aiming({ phase, progress: i / 40, landingX: 0.85, landingZ: -1 }), FRAME);
      expect(stage.carry).toBe("nothing");
      expect(stage.slots.every((slot) => slot.held === 0)).toBe(true);
      expect(stage.santa.at.y).toBeGreaterThan(stage.surface(0.85, -1));
    }
});

test("the Grinch hangs on the far side of his own shove, inside the machine", () => {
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

describe("bounces", () => {
  const glass = { count: 1, speed: 9, x: 1, z: 0, on: "glass" } as const;

  test("hitting the glass squashes him, shakes the machine and knocks off snow, once", () => {
    const stage = new Stage();
    stage.update(aiming({}), FRAME);
    stage.bursts.length = 0;
    stage.update(aiming({ knock: glass }), FRAME);
    expect(stage.santa.press).toBeGreaterThan(0.8);
    expect(stage.santa.pressX).toBe(1);
    expect(stage.shake).toBeGreaterThan(0.3);
    expect(stage.bursts.map(({ kind }) => kind)).toEqual(["snow", "pow"]);
    expect(stage.bursts[0]!.at.x).toBeGreaterThan(stage.santa.at.x);
    stage.bursts.length = 0;
    for (let i = 0; i < 90; ++i) stage.update(aiming({ knock: glass }), FRAME);
    expect(stage.bursts).toEqual([]);
    expect(stage.santa.press).toBeLessThan(0.05);
  });

  test("a harder hit shows more", () => {
    const shake = [2, 9].map((speed) => {
      const stage = new Stage();
      stage.update(aiming({}), FRAME);
      stage.update(aiming({ knock: { ...glass, speed } }), FRAME);
      return stage.shake;
    });
    expect(shake[1]).toBeGreaterThan(shake[0]! * 1.5);
  });

  test("the trolley sparks at the end of its rail", () => {
    const stage = new Stage();
    stage.update(aiming({ trolleyX: -4.5 }), FRAME);
    stage.bursts.length = 0;
    stage.update(aiming({ trolleyX: -4.5, knock: { count: 1, speed: 26, x: -1, z: 0, on: "rail" } }), FRAME);
    const [spark] = stage.bursts;
    expect(spark!.kind).toBe("sparkle");
    expect(spark!.at.x).toBeLessThan(-4.5);
    expect(spark!.at.y).toBeCloseTo(stage.layout.railY - 0.35);
  });

  test("joining a game or starting the next one replays no old bounce", () => {
    const stage = new Stage();
    stage.update(aiming({ knock: { ...glass, count: 7 } }), FRAME);
    expect(stage.knock).toBeUndefined();
    stage.update(aiming({ knock: { ...glass, count: 0 } }), FRAME);
    expect(stage.knock).toBeUndefined();
    stage.update(aiming({ knock: glass }), FRAME);
    expect(stage.knock).toEqual(glass);
  });

  test("he keeps swinging through the grab phases and calms down instead of stopping dead", () => {
    const stage = new Stage();
    const side = (i: number) => 1.6 * Math.sin(i / 12);
    for (let i = 0; i < 90; ++i) stage.update(aiming({ landingX: side(i), swingX: side(i) / 5 }), FRAME);
    const xs: number[] = [];
    for (let i = 0; i < 240; ++i) {
      stage.update(aiming({ phase: "carrying", progress: 0.5, landingX: 0 }), FRAME);
      xs.push(stage.santa.at.x);
    }
    const spread = (list: number[]) => Math.max(...list) - Math.min(...list);
    expect(spread(xs.slice(0, 90))).toBeGreaterThan(0.1);
    expect(spread(xs.slice(180))).toBeLessThan(spread(xs.slice(0, 90)) * 0.5);
  });
});

test("a lost jackpot lands before the result and never restocks the whole pile", () => {
  const stage = new Stage();
  const slots = SLOTS.map(({tier}) => ({tier, filled: false}));
  stage.update(aiming({}), FRAME);
  for (let i = 0; i < 90; i++) stage.update(aiming({slots, phase: "risking"}), FRAME);
  stage.update(aiming({slots, phase: "lifting", progress: 0.9, holding: true}), FRAME);
  const release = stage.jackpot.at.clone();
  stage.update(aiming({slots, phase: "slipped", progress: 0}), FRAME);
  expect(stage.jackpot.at).toEqual(release);
  stage.update(aiming({slots, phase: "slipped", progress: 0.32}), FRAME);
  expect(stage.jackpot.shown).toBe(1);
  expect(stage.jackpot.at.y).toBeLessThan(release.y);
  stage.update(aiming({slots, phase: "coal"}), FRAME);
  stage.bursts.length = 0;
  stage.update(aiming({}), FRAME);
  expect(stage.bursts.some(b => b.kind === "sparkle")).toBe(false);
  stage.slots.forEach((slot,i) => expect(slot.at.y).toBeCloseTo(stage.pile.seats[i]!.y));
});

test("a delivered ball does not flash up in the pile when he aims again at once", () => {
  const stage = new Stage();
  const slots = idleState.slots.map((slot, i) => ({ ...slot, filled: i !== 7 }));
  const base = { ...idleState, slots, targetSlot: 7 };
  stage.update({ ...base, phase: "carrying", progress: 0.9, holding: true }, FRAME);
  for (let i = 0; i <= 30; i++) stage.update({ ...base, phase: "dropping", progress: i / 31 }, FRAME);
  expect(stage.slots[7]!.shown).toBe(true);
  stage.update({ ...base, phase: "aiming", targetSlot: null }, FRAME);
  expect(stage.slots[7]!.shown).toBe(false);
  stage.update({ ...idleState, phase: "aiming" }, FRAME);
  expect(stage.slots[7]!.shown).toBe(true);
});
