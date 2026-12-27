import { expect, test } from "vitest";
import { RoundClock } from "../src/game/clock";
import { CHUTE, SLOTS } from "../shared/contract";
import { replay } from "../shared/sim";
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
  const run = new SoloRun(
    {
      ...createSampleService(
        () => 0,
        () => time,
      ),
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
    await advance(450);
    if (status !== "snatched") {
      await advance(300);
      expect(run.getState().holding).toBe(status === "slipped");
      await advance(750);
      if (run.phase === "carrying") await advance(1300);
    }
    expect(run.phase).toBe(status === "snatched" ? "snatched" : "slipped");
    expect(run.canes).toBe(status === "snatched" ? 10 : 9);
    expect(run.haul).toBe(0);
    await advance(1200);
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

test("3.5 seconds to unwrap, carrying the same sealed gift to the chute", async () => {
  const { run, advance, grab } = await play();
  await grab();
  expect(run.canSkip).toBe(false);
  run.skip();
  expect(run.getState()).toMatchObject({ phase: "plunging", holding: false, targetSlot: 7 });
  await advance(450);
  expect(run.getState().slots[7].filled).toBe(true);
  expect(run.phase).toBe("grabbing");
  await advance(300);
  expect(run.getState()).toMatchObject({ phase: "lifting", holding: true, prize: null });
  expect(run.getState().slots[7].filled).toBe(false);
  await advance(750);
  await advance(650);
  expect(run.getState()).toMatchObject({
    phase: "carrying",
    targetSlot: 7,
    holding: true,
    prize: null,
    progress: 0.5,
    trolleyX: CHUTE.x / 2,
    trolleyZ: CHUTE.z / 2,
  });
  await advance(650);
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
  await advance(700);
  expect(run.getState()).toMatchObject({ phase: "unwrapping", prize: { cents: 2900 } });
  await advance(720);
  expect(run.phase).toBe("deciding");
  expect(run.haul).toBe(0);
  run.keep();
  await advance(0);
  expect(run.haul).toBe(2900);
});

test("a failed grip can slip mid-lift or mid-carry and freezes at the slip point", async () => {
  for (const seed of [1, 0]) {
    const { run, advance, grab } = await play({
      async startTurn() {
        return { id: "a", seed, restockMs: SLOTS.map(() => 0) };
      },
      async finishSolo() {
        return { status: "slipped" };
      },
    });
    await grab();
    await advance(450);
    await advance(300);
    expect(run.getState().holding).toBe(true);
    await advance(200);
    if (seed === 0) {
      expect(run.phase).toBe("lifting");
      await advance(550);
      await advance(300);
      expect(run.getState()).toMatchObject({ phase: "carrying", holding: true });
      await advance(350);
    }
    const state = run.getState();
    expect(state).toMatchObject({ phase: "slipped", holding: false, prize: null });
    expect(state.trolleyX).toBeGreaterThan(CHUTE.x);
    expect(state.trolleyZ).toBeLessThan(CHUTE.z);
    if (seed === 0) expect(state.trolleyZ).toBeGreaterThan(0);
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
  await advance(4000);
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
  await advance(400);
  await advance(300);
  expect(run.getState()).toMatchObject({ phase: "lifting", holding: true });
  expect(run.getState().slots[7].filled).toBe(false);
});
