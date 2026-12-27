import { expect, test } from "vitest";
import { RoundClock } from "../src/game/clock";
import { CHUTE, SLOTS } from "../shared/contract";
import { evaluateLanding, initialState, replay } from "../shared/sim";
import { CARD_FACE_MS, FLIGHT_MS, LIFT_MS, OPEN_MS, PHASE_MS, unwrapMotion } from "../shared/timing";
import { SoloRun } from "../src/game/solo";
import { createSampleService, type SoloService } from "../src/game/service";

test("60 Hz and stalled frames produce the same log and match server replay", () => {
  const play = (frameMs: number) => {
    const clock = new RoundClock({ seed: 16 }, 1000);
    clock.input({ kind: "hold", yell: 0, level: 1 }, "keys", 1000);
    for (let i = 0; i < 300; i += frameMs) clock.advance(1000 + i);
    clock.input({ kind: "word", word: "right", yell: 0 }, "keys", 1300);
    clock.input({ kind: "end", yell: 0 }, "keys", 1300);
    clock.input({ kind: "hold", yell: 1, level: 1 }, "keys", 1310);
    for (let i = 0; i < 300; i += frameMs) clock.advance(1310 + i);
    clock.input({ kind: "word", word: "forward", yell: 1 }, "keys", 1610);
    clock.input({ kind: "end", yell: 1 }, "keys", 1610);
    clock.input({ kind: "hold", yell: 2, level: 1 }, "keys", 1780);
    clock.input({ kind: "word", word: "grab", yell: 2 }, "keys", 1780);
    clock.advance(2100);
    return clock;
  };
  const smooth = play(1000 / 60);
  const stalled = play(500);
  expect(stalled.log).toEqual(smooth.log);
  expect(stalled.state).toEqual(smooth.state);
  expect(stalled.state).toEqual(replay({ seed: 16 }, stalled.log));
  expect(stalled.state.tick).toBe(47);
  expect(stalled.state.trolleyZ).toBeLessThan(0);
  expect(stalled.state.trolleyX).toBeGreaterThan(0);
});

test("a snatched slot still refunds the cane after restock, and results are repeatable", async () => {
  let time = 0;
  const api = createSampleService(
    () => 0,
    () => time,
  );
  const first = await api.startTurn();
  const old = await api.startTurn();
  const drop = new RoundClock({ seed: first.seed }, 0);
  drop.input({ kind: "hold", level: 1, yell: 1 }, "keys", 0);
  drop.input({ kind: "word", word: "grab", yell: 1 }, "keys", 0);
  const win = await api.finishSolo(first.id, drop.log);
  expect(win.status).toBe("caught");
  expect(await api.finishSolo(first.id, [])).toEqual(win);
  expect((await api.startTurn()).restockMs[7]).toBe(3000);
  time += 3000;
  expect((await api.startTurn()).restockMs[7]).toBe(0);
  expect(await api.finishSolo(old.id, drop.log)).toEqual({ status: "snatched" });
});

async function play(overrides: Partial<SoloService> = {}) {
  let time = 0;
  const api = createSampleService(
    () => 0,
    () => time,
  );
  const run = new SoloRun(
    {
      ...api,
      // Without a filling, a turn starts right above the centre present.
      startTurn: () => api.startTurn(),
      ...overrides,
    },
    () => time,
  );
  async function advance(ms: number) {
    time += ms;
    run.frame();
    await Promise.resolve();
    await Promise.resolve();
  }
  async function grab() {
    run.input({ kind: "hold", level: 1, yell: 1 }, "keys");
    run.input({ kind: "word", word: "grab", yell: 1 }, "keys");
    await advance(20);
  }
  run.start();
  await advance(0);
  return { run, advance, grab };
}

test.each(["slipped", "snatched", "miss"] as const)(
  "a timed-out %s drop is settled once, with a refund only for snatched",
  async (status) => {
    let finishes = 0;
    const { run, advance } = await play({
      async finishSolo() {
        finishes++;
        return { status };
      },
    });
    expect(run.phase).toBe("aiming");
    expect(run.seconds).toBe(20);
    await advance(20000);
    expect(run.phase).toBe("plunging");
    await advance(PHASE_MS.plunging);
    if (status !== "snatched") {
      await advance(PHASE_MS.grabbing);
      expect(run.getState().holding).toBe(status === "slipped");
      await advance(PHASE_MS.lifting);
      if (run.phase === "carrying") await advance(PHASE_MS.carrying);
    }
    expect(run.phase).toBe(status === "snatched" ? "snatched" : "slipped");
    expect(run.canes).toBe(status === "snatched" ? 10 : 9);
    expect(run.haul).toBe(0);
    await advance(PHASE_MS[status === "snatched" ? "snatched" : "slipped"]);
    expect(run.phase).toBe("aiming");
    expect(finishes).toBe(1);
  },
);

test("a restored input log preserves the swing and advances controller counters across reload", () => {
  const before = new RoundClock({ seed: 7 }, 0);
  before.input({ kind: "hold", level: 1, yell: 1 }, "keys", 11000);
  before.input({ kind: "word", word: "left", yell: 1 }, "keys", 11600);
  before.input({ kind: "end", yell: 1 }, "keys", 11600);
  before.advance(12000);
  const resumed = new RoundClock({ seed: 7 }, -12000, before.log);
  resumed.advance(0);
  expect(resumed.state).toEqual(before.state);
  resumed.input({ kind: "hold", level: 1, yell: 1 }, "keys", 100);
  resumed.input({ kind: "word", word: "grab", yell: 1 }, "keys", 100);
  resumed.advance(150);
  expect(resumed.log.at(-1)?.yell).toBe(2);
  expect(resumed.state).toEqual(replay({ seed: 7 }, resumed.log));
});

test("the full sponsor card holds still for at least 1.5 seconds before the flip", () => {
  const open = unwrapMotion(OPEN_MS);
  expect(unwrapMotion(OPEN_MS + 1500)).toBe(open);
  expect(unwrapMotion(CARD_FACE_MS)).toBeGreaterThan(open);
  expect(unwrapMotion(PHASE_MS.unwrapping)).toBe(1);
});

test("the sealed gift reaches the chute and the sponsor stays readable before the flip", async () => {
  const { run, advance, grab } = await play();
  await grab();
  expect(run.canSkip).toBe(false);
  run.skip();
  expect(run.getState()).toMatchObject({ phase: "plunging", holding: false, targetSlot: 7 });
  expect(CARD_FACE_MS - OPEN_MS).toBeGreaterThanOrEqual(1700);
  expect(FLIGHT_MS + CARD_FACE_MS).toBeLessThan(7000);
  await advance(PHASE_MS.plunging);
  expect(run.getState().slots[7].filled).toBe(true);
  expect(run.phase).toBe("grabbing");
  await advance(PHASE_MS.grabbing);
  expect(run.getState()).toMatchObject({ phase: "lifting", holding: true, prize: null });
  expect(run.getState().slots[7].filled).toBe(false);
  await advance(PHASE_MS.lifting);
  await advance(PHASE_MS.carrying / 2);
  expect(run.getState()).toMatchObject({
    phase: "carrying",
    targetSlot: 7,
    holding: true,
    prize: null,
    progress: 0.5,
    trolleyX: CHUTE.x / 2,
    trolleyZ: CHUTE.z / 2,
  });
  await advance(PHASE_MS.carrying / 2);
  expect(run.getState()).toMatchObject({
    phase: "dropping",
    holding: false,
    prize: null,
    trolleyX: CHUTE.x,
    trolleyZ: CHUTE.z,
    landingX: CHUTE.x,
    landingZ: CHUTE.z,
    swingX: 0,
    swingZ: 0,
  });
  await advance(PHASE_MS.dropping);
  expect(run.getState()).toMatchObject({ phase: "unwrapping", prize: { cents: 2900 } });
  expect(run.opened).toBe(false);
  await advance(OPEN_MS);
  expect(run.opened).toBe(false);
  await advance(CARD_FACE_MS - OPEN_MS);
  expect(run.opened).toBe(true);
  await advance(PHASE_MS.unwrapping - CARD_FACE_MS);
  expect(run.phase).toBe("deciding");
  expect(run.haul).toBe(0);
  run.keep();
  await advance(0);
  expect(run.haul).toBe(2900);
});

test("a failed grip can slip mid-lift or mid-carry and freezes at the slip point", async () => {
  for (const slip of [310, 1300]) {
    const { run, advance, grab } = await play({
      async startTurn() {
        return { id: "a", seed: 1, restockMs: SLOTS.map(() => 0) };
      },
      async finishSolo() {
        return { status: "slipped", slipAt: LIFT_MS + slip };
      },
    });
    await grab();
    await advance(PHASE_MS.plunging);
    await advance(PHASE_MS.grabbing);
    expect(run.getState().holding).toBe(true);
    if (slip === 1300) {
      expect(slip).toBeGreaterThan(PHASE_MS.lifting);
      await advance(PHASE_MS.lifting);
      await advance(slip - PHASE_MS.lifting - 10);
      expect(run.getState()).toMatchObject({ phase: "carrying", holding: true });
    } else {
      expect(slip).toBeLessThan(PHASE_MS.lifting);
      await advance(slip - 10);
      expect(run.getState()).toMatchObject({ phase: "lifting", holding: true });
    }
    await advance(10);
    const state = run.getState();
    expect(state).toMatchObject({ phase: "slipped", holding: false, prize: null });
    expect(state.trolleyX).toBeGreaterThan(CHUTE.x);
    expect(state.trolleyZ).toBeLessThan(CHUTE.z);
    if (slip === 1300) expect(state.trolleyZ).toBeGreaterThan(0);
    await advance(400);
    expect(run.getState().trolleyZ).toBe(state.trolleyZ);
    expect(run.haul).toBe(0);
  }
});

test("waiting for a retry never shows an unconfirmed catch or takes a second cane", async () => {
  const logs: unknown[] = [];
  const { run, advance, grab } = await play({
    async finishSolo(_, log) {
      logs.push(structuredClone(log));
      if (logs.length === 1) throw new Error("offline");
      return { status: "snatched" };
    },
  });
  await grab();
  await advance(FLIGHT_MS);
  expect(run.getState()).toMatchObject({ phase: "plunging", holding: false, prize: null });
  expect(run.canes).toBe(9);
  run.retry!();
  await advance(0);
  await advance(0);
  expect(run.phase).toBe("snatched");
  expect(run.canes).toBe(10);
  expect(logs).toHaveLength(2);
  expect(logs[1]).toEqual(logs[0]);
});

test("the live pile never empties our present early or shows it twice", async () => {
  const { run, advance, grab } = await play({
    async finishSolo() {
      return { status: "slipped" };
    },
  });
  run.filled = SLOTS.map(() => true);
  await grab();
  run.filled = SLOTS.map((_, index) => index !== 7);
  await advance(100);
  expect(run.getState().slots[7].filled).toBe(true);
  run.filled = SLOTS.map(() => true);
  await advance(PHASE_MS.plunging);
  await advance(PHASE_MS.grabbing);
  expect(run.getState()).toMatchObject({ phase: "lifting", holding: true });
  expect(run.getState().slots[7].filled).toBe(false);
});

test("the caught ball stays the jackpot ball, on screen and in the replayed grab", async () => {
  const { run, advance, grab } = await play();
  await grab();
  for (const phase of ["plunging", "grabbing", "lifting", "carrying", "dropping", "unwrapping"] as const)
    await advance(PHASE_MS[phase]);
  expect(run.getState()).toMatchObject({ phase: "deciding", targetSlot: 7, jackpotSlot: 7 });
  run.feed();
  await advance(0);
  expect(run.getState()).toMatchObject({ phase: "risking", targetSlot: null, jackpotSlot: 7 });
});

test.each(["deciding", "risking"] as const)("a reload while %s still shows the caught ball", async (phase) => {
  const { run, advance } = await play({
    async startTurn() {
      return {
        id: "a", seed: 1, pile: 42, restockMs: SLOTS.map(() => 0),
        snapshot: {
          canes: 9, haul: 0, prizes: [], elapsedMs: 100, phase,
          decision: {
            status: "caught", slot: 3, offer: { min: 1, max: 2 },
            prize: { name: "Mug", cents: 1, shape: "mug", color: "#ffffff" },
          },
        },
      };
    },
    async startRisk() {
      return 9;
    },
  });
  expect(run.getState()).toMatchObject({
    phase, pile: 42, jackpotSlot: 3, targetSlot: phase === "deciding" ? 3 : null,
  });
  if (phase === "deciding") {
    run.feed();
    await advance(0);
    expect(run.getState()).toMatchObject({ phase: "risking", jackpotSlot: 3 });
  }
});

test("the jackpot is touched at its real size, and as hard to hold whichever ball it is", () => {
  const at = (jackpotSlot: number, trolleyX: number) =>
    evaluateLanding({ ...initialState({ seed: 1, mode: "risk", jackpotSlot }), jackpotX: 0, trolleyX }).status;
  expect(at(3, 0.85)).toBe("miss");
  for (let x = 0; x < 0.8; x += 0.02) expect(at(3, x)).toBe(at(7, x));
});
