// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import { challengesFor, isDone, noProgress, POT, potAfter } from "../shared/jackpot";
import { evaluateLanding, replay } from "../shared/sim";
import { grab } from "./soloFixture";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const alice = { playerKey: "a".repeat(64) };
const bob = { playerKey: "b".repeat(64) };
type Player = typeof alice;
const day = "2026-12-26";
const wins = (seed: number, at: number) =>
  evaluateLanding(replay({ seed, mode: "risk" }, grab(at))).status === "caught";

async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(internal.slots.seedSamples);
  const names = [
    await t.mutation(api.players.join, alice),
    await t.mutation(api.players.join, bob),
  ];
  const tick = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const state = async (player = alice, on = day) =>
    (await t.query(api.jackpot.state, { ...player, day: on }))!;

  /** Opens a turn and catches a card of this price, with this one waiting on a jackpot try. */
  async function caught(player: Player, cents = 2900, upgrade = 55_000) {
    await tick(3001);
    const { id: turnId } = await t.mutation(api.turns.startTurn, player);
    const args = { ...player, turnId };
    const result = await t.mutation(api.turns.finishSolo, { ...args, log: grab() });
    if (result.status !== "caught") throw new Error("Expected a catch");
    const toy = { name: "Test card", shape: "box", color: "#ffffff" } as const;
    await t.run((ctx) =>
      ctx.db.patch("turns", turnId, {
        result: { ...result, prize: { ...toy, cents } },
        upgrade: { ...toy, cents: upgrade },
      }),
    );
    return args;
  }
  /** Starts the try and finds a log that wins it, or one that misses. */
  async function risk(args: Player & { turnId: Id<"turns"> }, win: boolean, wait = 7600) {
    const seed = (await t.mutation(api.turns.startRisk, args))!;
    let at = 1;
    while (at < 450 && wins(seed, at) !== win) at++;
    expect(wins(seed, at)).toBe(win);
    await vi.advanceTimersByTimeAsync(wait);
    return { ...args, log: grab(at) };
  }
  return { t, names, tick, state, caught, risk };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(day + "T12:00Z"));
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("every day has one challenge of each kind, and none starts finished", () => {
  const sets = new Set<string>();
  for (let i = 0; i < 27; i++) {
    const set = challengesFor(new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10));
    expect(set).toHaveLength(3);
    expect(set.some((c) => isDone(c, noProgress))).toBe(false);
    sets.add(set.map((c) => c.label).join());
  }
  expect(sets.size).toBe(27);
  expect(() => challengesFor("2026-99-99")).toThrow("Expected UTC day");
  expect(potAfter(POT.max - 1, 500)).toBe(POT.max);
});

test("a lost card feeds the pot once, and a miss feeds nothing", async () => {
  const { t, state, caught, risk, tick } = await setup();
  expect(await state()).toEqual({ sample: true, pot: POT.start, bonus: 0, progress: noProgress, rares: [] });
  const lost = await risk(await caught(alice, 9500), false);
  expect(await t.mutation(api.turns.finishRisk, lost)).toBeNull();
  expect(await t.mutation(api.turns.finishRisk, lost)).toBeNull();
  await tick(30_000);
  expect(await state(bob)).toMatchObject({ pot: POT.start + 9500, progress: noProgress, rares: [] });

  await t.mutation(api.turns.startTurn, alice);
  await tick(23_000); // The aim runs out.
  expect((await state()).pot).toBe(POT.start + 9500);
});

test("an abandoned try feeds the pot when its timer fires", async () => {
  const { t, state, caught, tick } = await setup();
  await t.mutation(api.turns.startRisk, await caught(alice, 4500));
  await tick(10_001);
  await tick(60_000);
  expect((await state()).pot).toBe(POT.start + 4500);
});

test("two winners at once: the pot pays in full to one, then a fresh one to the other", async () => {
  const { t, state, caught, risk, names } = await setup();
  await t.run((ctx) => ctx.db.insert("pots", { sample: true, cents: 123_400 }));
  // Finish every challenge first, so their bonus does not blur the amounts.
  const progress = { cards: 50, cents: 1e7, rares: 50, upgrades: 50 };
  await t.run(async (ctx) => {
    for (const { _id: player } of await ctx.db.query("players").collect())
      await ctx.db.insert("dailyProgress", { player, sample: true, day, progress });
  });
  const a = await caught(alice);
  const b = await caught(bob);
  // Both tries run side by side.
  const tries = [await risk(a, true, 0), await risk(b, true, 0)];
  await vi.advanceTimersByTimeAsync(7600);
  const send = () => Promise.all(tries.map((args) => t.mutation(api.turns.finishRisk, args)));
  const first = await send();
  expect(first.map((card) => card?.cents)).toEqual([55_000, 55_000]);
  expect(await send()).toEqual(first);
  const { pot, rares } = await state();
  expect(pot).toBe(POT.start);
  expect(rares.map((win) => win.pot).sort()).toEqual([POT.start, 123_400]);
  expect(rares.map((win) => win.nickname).sort()).toEqual([...names].sort());
  expect(rares.filter((win) => win.mine)).toHaveLength(1);
  const bonuses = [await state(alice), await state(bob)].map((s) => s.bonus);
  expect(bonuses.sort()).toEqual([POT.start, 123_400]);
  // The pot is a bonus on the side. Hauls and the boards count cards only.
  const runs = await t.run((ctx) => ctx.db.query("runs").collect());
  expect(runs.map((run) => run.haul)).toEqual([55_000, 55_000]);
});

test("a rare card that is simply kept joins the history without the pot", async () => {
  const { t, state, caught, tick } = await setup();
  const args = await caught(alice, 87_500);
  expect((await state()).rares).toEqual([]); // Still at risk, so not a win yet.
  await t.mutation(api.turns.keep, args);
  await t.mutation(api.turns.keep, args);
  await tick(121_000);
  const { rares } = await state();
  expect(rares).toMatchObject([{ cents: 87_500, pot: null, mine: true }]);
  // Nothing in the public history identifies a player.
  expect(Object.keys(rares[0]).sort()).toEqual(["cents", "mine", "name", "nickname", "pot"]);
});

test("a cheaper upgrade leaves the pot alone", async () => {
  const { t, state, caught, risk } = await setup();
  const args = await risk(await caught(alice, 2900, 9500), true);
  expect((await t.mutation(api.turns.finishRisk, args))?.cents).toBe(9500);
  const after = await state();
  expect(after.rares).toEqual([]);
  expect(after.progress).toEqual({ cards: 1, cents: 9500, rares: 0, upgrades: 1 });
  expect(after.pot).toBeGreaterThanOrEqual(POT.start);
});

test("each challenge pays into the pot once a day, and the next UTC day starts afresh", async () => {
  const { t, state, caught } = await setup();
  const total = (n: number, on = day) => {
    const progress = { cards: n, cents: n * 2900, rares: 0, upgrades: 0 };
    return challengesFor(on).filter((c) => isDone(c, progress)).length;
  };
  for (let n = 1; n <= 9; n++) {
    await t.mutation(api.turns.keep, await caught(alice));
    const { pot, progress } = await state();
    expect(progress.cards).toBe(n);
    expect(pot).toBe(POT.start + total(n) * POT.challenge);
  }
  expect(total(9)).toBeGreaterThan(0);
  expect((await state(bob)).progress).toEqual(noProgress);

  const paid = (await state()).pot;
  vi.setSystemTime(new Date("2026-12-27T00:00:01Z"));
  expect((await state(alice, "2026-12-27")).progress).toEqual(noProgress);
  await t.mutation(api.turns.keep, await caught(alice));
  expect((await state(alice, "2026-12-27")).progress.cards).toBe(1);
  expect((await state()).progress.cards).toBe(9);
  expect((await state()).pot).toBe(paid);
});

test("samples and real products keep separate pots, and only players can read", async () => {
  const { t, state, caught, risk } = await setup();
  await t.mutation(api.turns.finishRisk, await risk(await caught(alice, 9500), false));
  await t.mutation(api.turns.keep, await caught(alice, 60_000));
  await t.run(async (ctx) => {
    for (const slot of await ctx.db.query("slots").collect())
      await ctx.db.patch("slots", slot._id, { sample: false });
  });
  expect(await state()).toEqual({ sample: false, pot: POT.start, bonus: 0, progress: noProgress, rares: [] });
  const stranger = { playerKey: "c".repeat(64), day };
  await expect(t.query(api.jackpot.state, stranger)).rejects.toThrow("Invalid player");
  await expect(state(alice, "today")).rejects.toThrow("Expected UTC day");
});
