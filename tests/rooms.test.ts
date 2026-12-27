// @vitest-environment edge-runtime
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import type { YellEvent } from "../shared/contract";
import { BUCKETS, COUNTDOWN_MS, DISPLAY_MS, FLIGHT_MS, TURN_MS, unpack } from "../shared/room";
import { pile } from "../convex/slots";

const modules = import.meta.glob("../convex/**/*.{ts,js}");
const key = (p: number) => ({ playerKey: String(p + 1).repeat(64) });
const hold = (yell = 1, level = 1): YellEvent => ({ kind: "hold", yell, level });
const end = (yell = 1): YellEvent => ({ kind: "end", yell });
const right = (yell = 1): YellEvent => ({ kind: "word", word: "right", yell });
const grab = (yell = 1): YellEvent => ({ kind: "word", word: "grab", yell });
const unwrapMs = FLIGHT_MS + DISPLAY_MS;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T10:00:00Z"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function setup(count = 2) {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  await t.mutation(internal.slots.seedSamples);
  for (let i = 0; i < 5; i++) await t.mutation(api.players.join, key(i));
  const roomId = await t.mutation(api.rooms.create, key(0));
  const args = (p = 0) => ({ roomId, ...key(p) });
  const live = (p = 0) => t.query(api.rooms.live, args(p));
  const code = (await live())!.code;
  const join = (p: number) => t.mutation(api.rooms.join, { ...key(p), code: code.toLowerCase() });
  const leave = (p: number) => t.mutation(api.rooms.leave, args(p));
  const ready = (p: number) => t.mutation(api.rooms.ready, { ...args(p), ready: true });
  const beat = (p: number) => t.mutation(api.rooms.heartbeat, args(p));
  // Frozen-time Convex transactions can round up by 1 ms after a commit.
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  for (let i = 1; i < count; i++) await join(i);
  const start = async () => {
    for (let i = 0; i < count; i++) await ready(i);
    await t.mutation(api.rooms.start, args());
    return (await live())!.turn!.id;
  };
  const push = (turnId: Id<"turns">, p: number, seq: number, event: YellEvent, age = 0) =>
    t.mutation(api.roomInputs.push, {
      turnId,
      ...key(p),
      seq,
      event,
      at: Date.now() - age,
      control: "voice",
    });
  const bucket = (turnId: Id<"turns">, p = 0, bucket = 0) =>
    t.query(api.roomInputs.bucket, { turnId, ...key(p), bucket });
  return { t, live, args, roomId, code, join, leave, ready, start, advance, push, bucket, beat };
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

test.each([2, 3, 4])(
  "%i seats rotate equally, settle once, rematch resets scores",
  async (count) => {
    const { t, live, start, push, args, advance, join, beat } = await setup(count);
    await start();
    await expect(join(4)).rejects.toThrow(/already started/);
    const order = count === 2 ? [0, 1, 0, 1] : Array.from({ length: count }, (_, i) => i);
    for (const pilot of order) {
      const turn = (await live())!.turn!;
      expect(turn.order).toEqual([
        pilot,
        ...Array.from({ length: count }, (_, i) => i).filter((i) => i !== pilot),
      ]);
      await advance(COUNTDOWN_MS + 3);
      for (let i = 0; i < count; i++) await beat(i);
      expect(await push(turn.id, pilot, 1, hold())).toBe("ok");
      expect(await push(turn.id, pilot, 2, grab())).toBe("ok");
      await advance(unwrapMs + 3);
      const scores = (await live())!.seats.map((s) => s.score);
      await t.mutation(internal.roomInputs.timeout, { turnId: turn.id });
      await t.mutation(internal.roomInputs.reveal, { turnId: turn.id });
      expect((await live())!.seats.map((s) => s.score)).toEqual(scores);
      await advance(2000);
    }
    expect((await live())!.status).toBe("finished");
    await expect(t.mutation(api.rooms.rematch, args(1))).rejects.toThrow();
    await t.mutation(api.rooms.rematch, args());
    expect((await live())!.seats.every((s) => !s.ready && !s.score)).toBe(true);
    expect((await live())!.status).toBe("lobby");
  },
);

test("no impersonation, pilot-only grab, server ticks, stale and duplicate rejection, old words", async () => {
  const { t, live, start, push, advance, bucket } = await setup();
  const id = await start();
  expect(await push(id, 0, 0, hold())).toBe("early");
  await advance(COUNTDOWN_MS + 3);
  expect(await live(3)).toBeNull();
  expect(await push(id, 3, 0, hold())).toBe("role");
  await expect(
    t.mutation(api.turns.finishSolo, { ...key(0), turnId: id, log: [] }),
  ).rejects.toThrow();
  await expect(
    t.mutation(api.roomInputs.push, {
      ...key(1),
      turnId: id,
      seq: 1,
      event: hold(),
      at: Date.now(),
      control: "voice",
      // @ts-expect-error server rejects a forged role
      player: 0,
    }),
  ).rejects.toThrow();
  expect(await push(id, 1, 1, hold(1, 2))).toBe("level");
  expect(await push(id, 1, 1, hold(), 1001)).toBe("stale");
  expect(await push(id, 1, 1, hold(), 999)).toBe("ok");
  expect(await push(id, 1, 1, hold())).toBe("sequence");
  expect(await push(id, 1, 0, hold())).toBe("sequence");
  expect(await push(id, 1, 2, grab())).toBe("role");
  await advance(100);
  expect(await push(id, 1, 3, end(), 9000)).toBe("ok");
  expect(await push(id, 1, 4, hold(2))).toBe("ok");
  expect(await push(id, 1, 5, hold())).toBe("yell");
  await advance(500);
  expect(await push(id, 1, 6, right())).toBe("ok");
  expect(await push(id, 1, 7, right())).toBe("yell");
  expect(await push(id, 1, 8, end(2))).toBe("ok");
  expect(await bucket(id, 3)).toEqual([]);
  const log = (await bucket(id)).map(unpack);
  expect(log.map((i) => i.tick)).toEqual([0, 6, 6, 36, 36]);
  expect(log.every((i) => i.player === 1)).toBe(true);
  await advance(1500);
  expect(await push(id, 1, 9, right(2))).toBe("yell");
  expect(await push(id, 0, 1, hold())).toBe("ok");
  expect(await push(id, 0, 2, right())).toBe("ok");
  expect(await push(id, 0, 3, end())).toBe("ok");
  expect(await push(id, 0, 4, grab())).toBe("ok");
  expect(await push(id, 1, 10, hold(3))).toBe("closed");
  expect(await push(id, 0, 5, grab())).toBe("closed");
});

test("hold flood cannot consume commands or block a stale end", async () => {
  const { start, advance, push } = await setup();
  const id = await start();
  await advance(COUNTDOWN_MS + 3);
  for (let i = 0; i < 10; i++) expect(await push(id, 0, i, hold())).toBe("ok");
  expect(await push(id, 0, 10, hold())).toBe("hold limit");
  expect(await push(id, 0, 11, right())).toBe("ok");
  expect(await push(id, 0, 12, end(), 5000)).toBe("ok");
  expect(await push(id, 1, 1, hold())).toBe("ok");
});

test("refresh in second twelve gets all buckets, then a departed host times out and is skipped", async () => {
  const { start, join, advance, push, bucket, live, leave, beat } = await setup();
  const id = await start();
  await advance(COUNTDOWN_MS + 3);
  for (let i = 0; i < 6; i++) {
    await push(id, 0, i, hold(i));
    await advance(2000);
  }
  await join(0);
  expect((await live())!.turn!.id).toBe(id);
  const rows = await Promise.all(Array.from({ length: BUCKETS }, (_, i) => bucket(id, 0, i)));
  expect(
    rows
      .flat()
      .map(unpack)
      .map((i) => i.tick),
  ).toEqual([0, 120, 240, 360, 480, 600]);
  await leave(0);
  expect(await push(id, 0, 7, grab(5))).toBe("role");
  expect((await live(1))!.host).toBe(1);
  await beat(1);
  await advance(TURN_MS - 12_000);
  expect((await live(1))!.turn!.tick).toBe(900);
  await advance(unwrapMs + 2005);
  const next = (await live(1))!.turn!;
  expect(next.order).toEqual([1, 0]);
  await advance(COUNTDOWN_MS + 3);
  await push(next.id, 1, 1, hold());
  await push(next.id, 1, 2, grab());
  await advance(unwrapMs + 2005);
  expect((await live(1))!.index).toBe(3);
});

test("missed heartbeats transfer host and an abandoned room reclaims the pile and log", async () => {
  const { t, beat, advance, start, roomId, live, push } = await setup();
  const turn = await start();
  await advance(10_000);
  await push(turn, 1, 1, hold());
  await beat(1);
  await advance(15_005);
  expect((await live(1))!.host).toBe(1);
  expect((await live(1))!.seats[0].away).toBe(true);
  await advance(160_000);
  expect(await live(1)).toBeNull();
  expect(await t.run((ctx) => pile(ctx, roomId))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("inputs").first())).toBeNull();
  expect(await t.run((ctx) => ctx.db.query("turns").first())).toBeNull();
});

test("private machine, delayed prize and score, independent from other rooms and solo", async () => {
  const { t, live, roomId, start, push, advance } = await setup();
  const other = await t.mutation(api.rooms.create, key(2));
  const untouched = await t.run((ctx) => pile(ctx, other));
  const before = await t.query(api.slots.live, key(0));
  const id = await start();
  vi.spyOn(Math, "random").mockReturnValue(0);
  await advance(COUNTDOWN_MS + 3);
  await push(id, 0, 1, hold());
  await push(id, 0, 2, grab());
  await advance(unwrapMs - 1);
  const privateView = (await live(1))!;
  expect(privateView.turn!.outcome).toBe("caught");
  expect(privateView.turn!.result).toBeNull();
  expect(JSON.stringify(privateView)).not.toMatch(
    /prize|cents|sourceUrl|generation|secret|Sample ·/,
  );
  expect(privateView.seats[0].score).toBe(0);
  expect(await t.run((ctx) => pile(ctx, other))).toEqual(untouched);
  expect(await t.query(api.slots.live, key(0))).toEqual(before);
  expect((await t.run((ctx) => pile(ctx, roomId)))[7].generation).toBe(2);
  await advance(3);
  const shown = (await live(1))!;
  const prize = shown.turn!.result!.prize!;
  expect(prize.name).toMatch(/Sample/);
  expect(shown.seats[0].score).toBe(prize.cents);
  expect(Object.keys(prize).sort()).toEqual(["cents", "color", "name", "shape"]);
});

test("a burst of late words can exhaust the command limit without blocking end", async () => {
  const { start, advance, push } = await setup();
  const id = await start();
  await advance(COUNTDOWN_MS + 3);
  for (let i = 1; i <= 8; i++) expect(await push(id, 1, i, hold(i))).toBe("ok");
  await advance(1000);
  for (let i = 9; i <= 13; i++) expect(await push(id, 1, i, hold(i))).toBe("ok");
  for (let i = 1; i <= 12; i++) expect(await push(id, 1, i + 13, right(i))).toBe("ok");
  expect(await push(id, 1, 26, right(13))).toBe("word limit");
  expect(await push(id, 1, 27, end(13), 4000)).toBe("ok");
});

test("a player in two matches has independent sequences, rate limits and buckets", async () => {
  const { t, start, advance, push, bucket } = await setup();
  const first = await start();
  const roomId = await t.mutation(api.rooms.create, key(0));
  const host = { roomId, ...key(0) };
  const code = (await t.query(api.rooms.live, host))!.code;
  await t.mutation(api.rooms.join, { ...key(2), code });
  for (const p of [0, 2]) await t.mutation(api.rooms.ready, { roomId, ...key(p), ready: true });
  await t.mutation(api.rooms.start, host);
  const second = (await t.query(api.rooms.live, host))!.turn!.id;
  await advance(COUNTDOWN_MS + 3);
  for (let i = 1; i <= 10; i++) expect(await push(first, 0, i, hold())).toBe("ok");
  expect(await push(first, 0, 11, hold())).toBe("hold limit");
  expect(await push(second, 0, 1, hold())).toBe("ok");
  expect(await bucket(second, 2)).toHaveLength(1);
  expect(await bucket(second, 1)).toEqual([]);
  expect(await bucket(first, 1)).toHaveLength(10);
});

test("heartbeats alone cannot keep an idle lobby around indefinitely", async () => {
  const { live, beat, advance } = await setup(1);
  for (let i = 0; i < 64 && (await live()); i++) {
    await beat(0);
    await advance(10_000);
  }
  expect(await live()).toBeNull();
});
