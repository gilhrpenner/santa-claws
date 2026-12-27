// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import type { Input } from "../shared/contract";
import { slotTiers } from "../shared/machine";
import { evaluateLanding, replay } from "../shared/sim";
import { aim } from "./aim";
import { firstTarget, grab } from "./soloFixture";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const alice = { playerKey: "a".repeat(64) };
const bob = { playerKey: "b".repeat(64) };
const unknown = { playerKey: "c".repeat(64) };
async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(internal.slots.seedSamples);
  const nickname = await t.mutation(api.players.join, alice);
  const start = (player = alice) => t.mutation(api.turns.startTurn, player);
  const live = () => t.query(api.slots.live, alice);
  const run = () => t.run((ctx) => ctx.db.query("runs").first());
  const tick = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const turn = await start();
  const args = { ...alice, turnId: turn.id };
  const finish = (log = grab()) => t.mutation(api.turns.finishSolo, { ...args, log });
  return { t, start, live, tick, turn, args, finish, nickname, run };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T12:00Z"));
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("anonymous identity is stable, hashed, required on reads and writes, and pilot-only", async () => {
  const { t, nickname, args } = await setup();
  expect(await t.mutation(api.players.join, alice)).toBe(nickname);
  const player = await t.run((ctx) => ctx.db.query("players").unique());
  expect(player?.secretHash).toHaveLength(64);
  expect(JSON.stringify(player)).not.toContain(alice.playerKey);
  await expect(t.query(api.slots.live, unknown)).rejects.toThrow("Invalid player");
  await expect(t.mutation(api.turns.startTurn, unknown)).rejects.toThrow("Invalid player");
  await t.mutation(api.players.join, bob);
  const wrong = { ...args, ...bob };
  await expect(t.mutation(api.turns.finishSolo, { ...wrong, log: grab() })).rejects.toThrow(
    "Not your",
  );
  await expect(t.mutation(api.turns.keep, wrong)).rejects.toThrow("Not your");
  await expect(t.mutation(api.turns.startRisk, wrong)).rejects.toThrow("Not your");
  await expect(t.mutation(api.turns.finishRisk, { ...wrong, log: [] })).rejects.toThrow("Not your");
});

test("a turn is settled on the filling its player saw, even after a reload", async () => {
  const { t } = await setup();
  await t.mutation(api.players.join, bob);
  const start = (pile?: number) => t.mutation(api.turns.startTurn, { ...bob, pile });
  for (const pile of [-1, 1.5, 2 ** 32, NaN])
    await expect(start(pile)).rejects.toThrow("Invalid pile");
  const seed = 4;
  const turn = await start(seed);
  expect(turn.pile).toBe(seed);
  expect(await start(9)).toMatchObject({ id: turn.id, pile: seed });
  const round = { seed: turn.seed, pile: seed };
  const log = aim(3, round).grab();
  const local = evaluateLanding(replay(round, log));
  expect(local).toMatchObject({ status: "caught", slot: 3 });
  vi.advanceTimersByTime(4000);
  const result = await t.mutation(api.turns.finishSolo, { ...bob, turnId: turn.id, log });
  expect(result).toMatchObject({ status: "caught", slot: 3 });
  expect((await t.query(api.slots.live, alice))!.filled[3]).toBe(false);
  // The jackpot round is for the same ball, also after a reload.
  await t.mutation(api.turns.startRisk, { ...bob, turnId: turn.id });
  expect(await start()).toMatchObject({ phase: "risking", pile: seed, decision: { slot: 3 } });
});

test.each([0, 3001])("two pilots, one slot, one refund even after %i ms", async (ms) => {
  const { t, start, live, tick, finish, turn } = await setup();
  await t.mutation(api.players.join, bob);
  const other = await start(bob);
  expect(await live()).toEqual({
    sample: true,
    active: 2,
    grabs: [],
    filled: Array(slotTiers.length).fill(true),
  });
  expect(Object.keys(turn).sort()).toEqual([
    "canes",
    "decision",
    "elapsedMs",
    "haul",
    "id",
    "phase",
    "prizes",
    "restockMs",
    "seed",
  ]);
  expect(turn.decision).toBeNull();
  const first = await finish();
  expect(first.status).toBe("caught");
  expect((await live())!.filled[firstTarget]).toBe(false);
  expect((await live())!.grabs).toHaveLength(1);
  expect(await finish([])).toEqual(first);
  if (ms) await tick(ms);
  expect((await live())!.filled[firstTarget]).toBe(!!ms);
  const args = { ...bob, turnId: other.id, log: grab() };
  expect(await t.mutation(api.turns.finishSolo, args)).toEqual({ status: "snatched" });
  expect(await t.mutation(api.turns.finishSolo, args)).toEqual({ status: "snatched" });
  expect((await start(bob)).canes).toBe(9);
  expect((await live())?.grabs).toHaveLength(1);
});

test("reload at 12 seconds resumes same seed, canes and haul, including a pending choice", async () => {
  const { t, tick, args, finish, start, turn, run } = await setup();
  expect(turn.canes).toBe(9);
  await tick(12001);
  expect(await start()).toEqual({ ...turn, elapsedMs: 12000 });
  const result = await finish();
  expect(await start()).toMatchObject({ id: turn.id, phase: "deciding", decision: result });
  await t.mutation(api.turns.keep, args);
  await t.mutation(api.turns.keep, args);
  expect(await t.mutation(api.turns.startRisk, args)).toBeNull();
  expect((await run())?.prizes).toHaveLength(1);
  await tick(3001);
  const next = await start();
  expect(next).toMatchObject({ canes: 8, haul: 2900, prizes: [{ cents: 2900 }] });
  expect(await start()).toEqual(next);
});

test("old timers do not settle a newer phase, unanswered decisions are kept once", async () => {
  const { t, tick, args, finish, run, live } = await setup();
  await finish();
  await tick(119999);
  expect((await run())?.haul).toBe(0);
  await tick(5);
  expect((await run())?.haul).toBe(2900);
  expect((await live())?.active).toBe(0);
  await t.mutation(api.turns.keep, args);
  expect((await run())?.prizes).toHaveLength(1);
});

test("a risk is free and repeatable, reload hides escrow, only a win pays", async () => {
  const { t, args, finish, start, tick, run } = await setup();
  expect(await finish()).toMatchObject({ offer: { min: 9500, max: 41000 } });
  const seed = await t.mutation(api.turns.startRisk, args);
  expect(seed).not.toBeNull();
  expect(await t.mutation(api.turns.startRisk, args)).toBe(seed);
  await expect(t.mutation(api.turns.keep, args)).rejects.toThrow("Cannot keep");
  await tick(1001);
  const resumed = await start();
  expect(resumed).toMatchObject({ phase: "risking", canes: 9, seed, elapsedMs: 1000 });
  expect(JSON.stringify(resumed)).not.toContain("boots");
  // The box slides over the middle, so an unmoved drop wins if timed right.
  let at = 1;
  const grip = () => evaluateLanding(replay({ seed: seed!, mode: "risk" }, grab(at))).grip;
  while (at < 400 && evaluateLanding(replay({ seed: seed!, mode: "risk" }, grab(at))).status !== "caught") at++;
  const log = grab(at);
  expect(grip()).toBeGreaterThan(0);
  await tick(Math.ceil((at * 1000) / 60));
  const upgrade = await t.mutation(api.turns.finishRisk, { ...args, log });
  expect(upgrade?.cents).toBe(9500);
  expect(await t.mutation(api.turns.finishRisk, { ...args, log: [] })).toEqual(upgrade);
  expect(await t.mutation(api.turns.startRisk, args)).toBe(seed);
  await tick(125000);
  expect(await run()).toMatchObject({ canes: 9, haul: 9500, prizes: [upgrade] });
});

test("abandoned aim and risk time out once, with no late reward", async () => {
  const { t, tick, args, finish, start, run } = await setup();
  await finish();
  await t.mutation(api.turns.startRisk, args);
  await tick(10001);
  expect(await t.mutation(api.turns.finishRisk, { ...args, log: grab(60) })).toBeNull();
  const next = await start();
  await tick(22001);
  expect(
    await t.mutation(api.turns.finishSolo, {
      ...alice,
      turnId: next.id,
      log: grab(),
    }),
  ).toEqual({ status: "miss" });
  expect(await run()).toMatchObject({ canes: 8, haul: 0, prizes: [] });
});

test("rejects oversize, too-fast, unordered, out-of-bounds and post-grab logs without spending again", async () => {
  const { t, finish, turn, args, start } = await setup();
  const [hold, word] = grab();
  for (const log of [
    [],
    Array(401).fill(hold),
    grab(1200),
    grab(-1),
    grab(0.1),
    grab(31),
    [{ ...hold, level: NaN }],
    [{ ...hold, level: 1.1 }],
    [{ ...hold, level: -1 }],
    [{ ...hold, player: 1 }],
    [hold, { ...word, seq: 0 }],
    [word],
    [hold, word, { ...hold, tick: 1, seq: 2 }],
    [{ ...hold, tick: 1 }, word],
    [hold, { ...hold, yell: 0, seq: 1 }],
    [hold, { ...word, control: "voice" }],
  ])
    await expect(finish(log)).rejects.toThrow();
  expect(await start()).toEqual(turn);
  await finish(grab(29));
  await t.mutation(api.turns.startRisk, args);
  for (const log of [[], grab(480), grab(31), Array(401).fill(hold)]) {
    await expect(t.mutation(api.turns.finishRisk, { ...args, log })).rejects.toThrow();
  }
});

test("the last choice closes the run, and a guest score never reaches the boards", async () => {
  const { t, start, tick, nickname, run } = await setup();
  const board = () => t.query(api.runs.board, { ...alice, day: "2026-12-26" });
  const latest = () => t.query(api.runs.latest, alice);
  expect(await latest()).toBeNull();
  for (let i = 0; i < 10; i++) {
    const turn = await start();
    const args = { ...alice, turnId: turn.id };
    expect(turn.canes).toBe(9 - i);
    await t.mutation(api.turns.finishSolo, { ...args, log: grab() });
    expect((await board()).today).toEqual([]);
    await t.mutation(api.turns.keep, args);
    await tick(3001);
  }
  expect(await run()).toMatchObject({ status: "done", canes: 0, haul: 29000 });
  expect(await board()).toEqual({ today: [], allTime: [] });
  expect(await latest()).toMatchObject({ haul: 29000, nickname, saved: false });
  expect(await start()).toMatchObject({ canes: 9, haul: 0 });
});

test("accepts a late voice word during its pending window and ignores a stale one after dropout", async () => {
  const { finish, tick, start, t, args } = await setup();
  function late(at: number): Input[] {
    const voice = { control: "voice" as const, player: 0 };
    return [
      { ...voice, seq: 0, kind: "hold", level: 1, yell: 1, tick: 0 },
      { ...voice, seq: 1, kind: "end", yell: 1, tick: 5 },
      { ...voice, seq: 2, kind: "hold", level: 1, yell: 2, tick: 6 },
      { ...voice, seq: 3, kind: "word", word: "grab", yell: 1, tick: at },
    ];
  }
  await tick(2000);
  // The stale word cannot grab. The simulated drop would instead be at 20 seconds.
  await expect(finish(late(96))).rejects.toThrow("too fast");
  expect((await finish(late(94))).status).toBe("caught");
  await t.mutation(api.turns.keep, args);
  const next = await start();
  await tick(20000);
  const result = await t.mutation(api.turns.finishSolo, { ...alice, turnId: next.id, log: [] });
  await tick(2200);
  expect(
    await t.mutation(api.turns.finishSolo, { ...alice, turnId: next.id, log: grab() }),
  ).toEqual(result);
});

test("a marginal grab slips at the same physics tick on the server and in replay", async () => {
  const { finish, tick, turn, live } = await setup();
  const voice = { player: 0, control: "voice", yell: 1 } as const;
  const log: Input[] = [
    { ...voice, tick: 0, seq: 0, kind: "hold", level: 0.38 },
    { ...voice, tick: 5, seq: 1, kind: "word", word: "right" },
    { ...voice, tick: 5, seq: 2, kind: "end" },
    ...grab(80).map((event) => ({ ...event, yell: 2, seq: event.seq + 3 })),
  ];
  const landing = evaluateLanding(replay({ seed: turn.seed }, log));
  expect(landing.status).toBe("slipped");
  await tick(1400);
  const result = await finish(log);
  expect(result).toEqual({ status: "slipped", slipAt: landing.slipAt });
  expect(await finish()).toEqual(result);
  expect((await live())!.filled[7]).toBe(true);
});
