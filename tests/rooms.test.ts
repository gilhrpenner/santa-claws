// @vitest-environment edge-runtime
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { pile } from "../convex/slots";
import type { Input } from "../shared/contract";
import { isPileSeed } from "../shared/pile";
import {
  firstStart,
  nextStart,
  RACE_CONTESTED_SLIP_AT,
  RACE_COUNTDOWN_MS,
  RACE_LATE_MS,
  RACE_MS,
  RACE_SETTLE_MS,
  replayAttempt,
} from "../shared/race";
import { drive } from "./raceAim";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const key = (p: number) => ({ playerKey: String(p + 1).repeat(64) });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T10:00:00Z"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function setup(count = 2, filling?: number) {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  await t.mutation(internal.slots.seedSamples);
  for (let i = 0; i < 5; i++) await t.mutation(api.players.join, key(i));
  const roomId = await t.mutation(api.rooms.create, key(0));
  await t.run((ctx) => ctx.db.patch("rooms", roomId, { pile: filling }));
  const args = (p = 0) => ({ roomId, ...key(p) });
  const live = (p = 0) => t.query(api.rooms.live, args(p));
  const race = async (p = 0) => (await live(p))!.race!;
  const code = (await live())!.code;
  const join = (p: number) => t.mutation(api.rooms.join, { ...key(p), code: code.toLowerCase() });
  const leave = (p: number) => t.mutation(api.rooms.leave, args(p));
  const ready = (p: number) => t.mutation(api.rooms.ready, { ...args(p), ready: true });
  const beat = (p: number) => t.mutation(api.rooms.heartbeat, args(p));
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  /** Moves the clock to this long after the starting whistle. */
  const at = async (ms: number) => advance((await race(1)).startsAt + ms - Date.now());
  const atTick = (tick: number) => at(Math.ceil((tick * 1000) / 60));
  for (let i = 1; i < count; i++) await join(i);
  const start = async () => {
    for (let i = 0; i < count; i++) await ready(i);
    await t.mutation(api.rooms.start, args());
    return race();
  };
  const grab = async (
    p: number,
    log: Input[],
    more: { attempt?: number; generations?: number[] } = {},
  ) => {
    const { id, mine, slots } = await race(p);
    return t.mutation(api.races.grab, {
      ...key(p),
      raceId: id,
      attempt: mine.attempt,
      generations: slots.map((s) => s.generation),
      log,
      ...more,
    });
  };
  /** Steers to a ball and grabs it as soon as the clock allows. */
  const fetch = async (p: number, slot: number, from?: number) => {
    const { mine, pile } = await race(p);
    const log = drive(mine.start, slot, pile, from);
    await atTick(log.at(-1)!.tick);
    return grab(p, log);
  };
  return {
    t, live, race, args, roomId, code, join, leave, ready, start, advance, at, atTick, grab, fetch, beat,
  };
}

test("two to four seats, ready and host checks, stable colours and lobby handoff", async () => {
  const { t, live, join, args, leave, ready, roomId, code } = await setup(1);
  expect(code).toMatch(/^[A-Z2-9]{5}$/);
  await ready(0);
  await expect(t.mutation(api.rooms.start, args())).rejects.toThrow(/ready/);
  for (const p of [1, 2, 3, 1]) expect(await join(p)).toBe(roomId);
  await expect(join(4)).rejects.toThrow(/full/);
  await expect(t.mutation(api.rooms.start, args(1))).rejects.toThrow(/host/);
  await expect(t.mutation(api.rooms.start, args())).rejects.toThrow(/ready/);
  await leave(0);
  expect(await live()).toBeNull();
  expect((await live(1))!.host).toBe(1);
  await join(4);
  expect((await live(4))!.me).toBe(0);
  expect((await live(1))!.me).toBe(1);
  await expect(t.mutation(api.rooms.ready, { ...args(0), ready: true })).rejects.toThrow();
  for (const i of [1, 2, 3, 4]) await leave(i);
  expect(await t.run((ctx) => pile(ctx, roomId))).toEqual([]);
  await expect(join(2)).rejects.toThrow(/not found/);
});

const secrets = /prize|cents|sourceUrl|secret|Sample ·/;
/** A grab with no steering, straight down from where he hangs. */
const dive = (tick: number): Input[] => [
  { kind: "hold", yell: 1, level: 1, player: 0, seq: 0, tick, control: "keys" },
  { kind: "word", word: "grab", yell: 1, player: 0, seq: 1, tick, control: "keys" },
];

test.each([2, 3, 4])("%i players race at once, then see one result and can rematch", async (count) => {
  const { t, live, race, args, join, start, at, advance, fetch } = await setup(count, 77);
  const { startsAt, endsAt, finishesAt } = await start();
  // Frozen-time Convex transactions can round up by 1 ms after a commit.
  expect(Math.abs(startsAt - Date.now() - RACE_COUNTDOWN_MS)).toBeLessThanOrEqual(1);
  expect(endsAt - startsAt).toBe(RACE_MS);
  await expect(join(4)).rejects.toThrow(/already started/);
  await expect(t.mutation(api.rooms.rematch, args())).rejects.toThrow();
  for (let p = 0; p < count; p++) {
    const theirs = await race(p);
    expect(theirs.mine.start).toEqual(firstStart(77));
    expect([theirs.pile, theirs.players.length]).toEqual([77, count]);
    expect(await fetch(p, 5 + p, 500 + 20 * p)).toBe("ok");
    expect((await race(p)).mine.last).toMatchObject({ outcome: "caught", slot: 5 + p });
  }
  await at(RACE_MS + RACE_SETTLE_MS - 5);
  expect((await live())!.status).toBe("playing");
  expect(JSON.stringify(await live())).not.toMatch(secrets);
  await advance(10);
  expect(Date.now()).toBeGreaterThanOrEqual(finishesAt);
  const room = (await live())!;
  expect(room.status).toBe("finished");
  const results = room.race!.results!;
  expect(results).toHaveLength(count);
  for (let p = 0; p < count; p++) {
    expect((await race(p)).results).toEqual(results);
    const own = results.find((r) => r.seat === p)!;
    expect(own.prizes.map((x) => x.slot)).toEqual([5 + p]);
    expect(own.prizes[0].prize.name).toMatch(/Sample/);
    expect(room.seats[p].score).toBe(own.cents);
  }
  await expect(t.mutation(api.rooms.rematch, args(1))).rejects.toThrow();
  await t.mutation(api.rooms.rematch, args());
  const again = (await live(1))!;
  expect(again).toMatchObject({ status: "lobby", race: null });
  expect(again.seats.every((s) => !s.ready && !s.score)).toBe(true);
  expect(isPileSeed(again.pile!) && again.pile !== 77).toBe(true);
  expect(await t.run((ctx) => ctx.db.query("races").first())).toBeNull();
});

test("one ball goes to the first grab received and everyone else slips", async () => {
  const { race, start, atTick, grab } = await setup(3, 77);
  await start();
  const before = await race();
  const generations = before.slots.map((s) => s.generation);
  const log = drive(before.mine.start, 6, 77);
  await atTick(log.at(-1)!.tick);
  const replies = await Promise.all([2, 0, 1].map((p) => grab(p, log, { generations })));
  expect(replies).toEqual(["ok", "ok", "ok"]);
  const views = await Promise.all([0, 1, 2].map(race));
  expect(views.map((r) => r.mine.last!.outcome).sort()).toEqual(["caught", "slipped", "slipped"]);
  for (const { mine, players } of views) {
    expect(mine.last!.slot).toBe(6);
    expect(mine.last!.contested).toBe(mine.last!.outcome === "slipped");
    if (mine.last!.contested) expect(mine.last!.slipAt).toBe(RACE_CONTESTED_SLIP_AT);
    expect(players).toEqual(views[0].players);
  }
  expect(views[0].players.flatMap((p) => p.collected)).toEqual([6]);
  expect(views[0].slots[6]).toEqual({ filled: false, generation: generations[6] + 1 });
});

test("different balls go to different players at the same moment", async () => {
  const { race, start, atTick, grab } = await setup(2, 77);
  const { mine } = await start();
  const logs = [6, 8].map((slot) => drive(mine.start, slot, 77, 300));
  await atTick(300);
  await Promise.all(logs.map((log, p) => grab(p, log)));
  expect((await race()).players.map((p) => p.collected)).toEqual([[6], [8]]);
});

test("an empty stand misses, then refills after three seconds as a new generation", async () => {
  const { race, start, at, fetch, atTick, grab } = await setup(2, 77);
  const { slots, mine } = await start();
  const { generation } = slots[7];
  await fetch(0, 7, 200);
  await atTick(300);
  // Player 1 could already see the gap.
  await grab(1, drive(mine.start, 7, 77, 300));
  expect((await race(1)).mine.last).toMatchObject({ outcome: "miss", contested: false, slot: null });
  await at((200 * 1000) / 60 + 2950);
  expect((await race()).slots[7]).toEqual({ filled: false, generation: generation + 1 });
  await at((200 * 1000) / 60 + 3050);
  expect((await race()).slots[7]).toEqual({ filled: true, generation: generation + 1 });
  // He missed, so he is still hanging over it.
  await atTick(420);
  expect(await grab(1, dive(420))).toBe("ok");
  expect((await race()).players[1].collected).toEqual([7]);
});

test("a player grabs again and again, and both sides agree where each attempt starts", async () => {
  const { race, start, atTick, grab } = await setup(2, 77);
  let { mine } = await start();
  for (const slot of [10, 6, 11, 7, 10]) {
    const log = drive(mine.start, slot, 77);
    const state = replayAttempt(mine.start, log, 77)!;
    await atTick(log.at(-1)!.tick);
    expect(await grab(0, log)).toBe("ok");
    const after = (await race()).mine;
    expect(after.attempt).toBe(mine.attempt + 1);
    expect(after.last).toMatchObject({ outcome: "caught", slot, x: state.trolleyX });
    expect(after.start).toEqual(nextStart(after.last!, state));
    expect(after.start.tick).toBe(log.at(-1)!.tick + 120);
    mine = after;
  }
  expect((await race(1)).players[0].collected).toEqual([10, 6, 11, 7, 10]);
  expect((await race(1)).mine).toMatchObject({ attempt: 0, last: null });
});

test("a pre-buzzer grab can finish in flight, with a short allowance for delivery", async () => {
  const { live, race, start, at, grab, advance } = await setup(2);
  await start();
  await at(RACE_MS + 110);
  expect(await grab(0, dive(1799))).toBe("ok");
  expect(await grab(1, dive(1800))).toBe("invalid");
  await at(RACE_MS + 250);
  expect(await grab(1, dive(1799))).toBe("closed");
  expect((await race()).results).toBeNull();
  await advance(RACE_SETTLE_MS + 5);
  expect((await live())!.status).toBe("finished");
  expect((await race()).results!.map((r) => [r.seat, r.balls, r.winner])).toEqual([
    [0, 1, true],
    [1, 0, false],
  ]);
});

test("refuses impersonators, bad clocks, replays and claims", async () => {
  const { t, live, race, start, at, atTick, grab } = await setup(2);
  const { id } = await start();
  const generations = Array<number>(13).fill(1);
  const raw = (p: number, log: Input[]) =>
    t.mutation(api.races.grab, { ...key(p), raceId: id, attempt: 0, generations, log });
  expect(await grab(0, dive(0))).toBe("early");
  expect(await live(3)).toBeNull();
  await atTick(300);
  expect(await raw(3, dive(300))).toBe("role");
  expect(await grab(0, dive(330))).toBe("early");
  await at(5000 + RACE_LATE_MS + 10);
  expect(await grab(0, dive(300))).toBe("stale");
  await atTick(400);
  expect(await grab(0, dive(400), { attempt: 1 })).toBe("sequence");
  expect(await grab(0, dive(400), { generations: [1] })).toBe("invalid");
  for (const log of [
    [],
    dive(400).slice(1),
    dive(400).reverse(),
    dive(400).map((i) => ({ ...i, player: 1 })),
    dive(400).map((i) => ({ ...i, tick: 400.5 })),
    [...dive(390), ...dive(400).map((i) => ({ ...i, seq: i.seq + 2 }))],
    dive(400).map((i) => (i.kind === "hold" ? { ...i, level: 2 } : i)),
  ])
    expect(await grab(0, log)).toBe("invalid");
  await expect(
    t.mutation(api.races.grab, {
      ...key(0),
      raceId: id,
      attempt: 0,
      generations,
      log: dive(400),
      // @ts-expect-error nobody can claim a ball
      slot: 0,
    }),
  ).rejects.toThrow();
  expect((await race()).mine.attempt).toBe(0);
  expect(await grab(0, dive(400))).toBe("ok");
  // The same message twice, and a grab while he is still flying.
  expect(await raw(0, dive(400))).toBe("sequence");
  await atTick(500);
  expect(await grab(0, dive(500))).toBe("invalid");
});

test("steering works all the way to the buzzer", async () => {
  const { race, start, atTick, grab } = await setup(2, 77);
  const { mine } = await start();
  const log = drive(mine.start, 9, 77, 1700);
  await atTick(1700);
  expect(await grab(0, log)).toBe("ok");
  expect((await race()).mine.last).toMatchObject({ outcome: "caught", slot: 9, tick: 1700 });
});

test("a reload rejoins mid race, a host who leaves keeps their balls and the race ends on time", async () => {
  const { race, live, join, leave, beat, start, fetch, at, grab } = await setup(3, 77);
  await start();
  await fetch(0, 6);
  const before = await race();
  await join(0);
  expect(await race()).toEqual(before);
  await leave(0);
  expect(await live()).toBeNull();
  expect((await live(1))!.host).toBe(1);
  for (const s of [10, 20, 29]) {
    await at(s * 1000);
    await beat(1);
  }
  await expect(join(0)).rejects.toThrow(/already started/);
  expect(await grab(1, drive((await race(1)).mine.start, 7, 77, 1740))).toBe("ok");
  await at(RACE_MS + RACE_SETTLE_MS + 5);
  const results = (await race(1)).results!;
  expect(results.map((r) => r.balls).sort()).toEqual([0, 1, 1]);
  expect(results.find((r) => r.seat === 0)!.balls).toBe(1);
});

test("rooms keep their own pile and never touch the solo machine or feed", async () => {
  const { t, start, fetch } = await setup(2, 77);
  const other = await t.mutation(api.rooms.create, key(2));
  const untouched = await t.run((ctx) => pile(ctx, other));
  const before = await t.query(api.slots.live, key(0));
  await start();
  await fetch(0, 6);
  expect(await t.run((ctx) => pile(ctx, other))).toEqual(untouched);
  expect(await t.query(api.slots.live, key(0))).toEqual(before);
});

test("missed heartbeats hand over the host and an abandoned room is reclaimed", async () => {
  const { t, beat, advance, start, roomId, live } = await setup();
  await start();
  await advance(10_000);
  await beat(1);
  await advance(15_005);
  expect((await live(1))!.host).toBe(1);
  expect((await live(1))!.seats[0].away).toBe(true);
  await advance(160_000);
  expect(await live(1)).toBeNull();
  expect(await t.run((ctx) => pile(ctx, roomId))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("races").first())).toBeNull();
});

test("heartbeats alone cannot keep an idle lobby around indefinitely", async () => {
  const { live, beat, advance } = await setup(1);
  for (let i = 0; i < 64 && (await live()); i++) {
    await beat(0);
    await advance(10_000);
  }
  expect(await live()).toBeNull();
});
