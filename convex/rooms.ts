import { RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError, v, type Infer } from "convex/values";
import { COUNTDOWN_MS, TURN_MS } from "../shared/room";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { checkPlayerSecret, credentials } from "./players";
import { resetLimits } from "./roomInputs";
import { snapshot } from "./roomValues";
import { pile, stock } from "./slots";

type Room = Doc<"rooms">;
type Seat = Room["seats"][number];
const awayMs = 25_000;
const idleMs = 10 * 60_000;
const roomArgs = { ...credentials, roomId: v.id("rooms") };
const limits = new RateLimiter(components.rateLimiter, {
  createRoom: { kind: "token bucket", rate: 4, period: 60_000, capacity: 5 },
});
const find = (ctx: QueryCtx, code: string) =>
  ctx.db
    .query("rooms")
    .withIndex("by_code", (q) => q.eq("code", code))
    .unique();

function newSeat(player: Doc<"players">, seat: number): Seat {
  return {
    player: player._id,
    nickname: player.nickname,
    seat,
    ready: false,
    score: 0,
    seen: Date.now(),
    away: false,
    left: false,
  };
}

function hostFor(seats: Seat[], current: number) {
  const online = seats.filter((s) => !s.left && !s.away);
  return (
    online.find((s) => s.seat === current)?.seat ??
    online[0]?.seat ??
    seats.find((s) => !s.left)?.seat ??
    current
  );
}

async function member(ctx: QueryCtx, args: { playerKey: string; roomId: Id<"rooms"> }) {
  const player = await checkPlayerSecret(ctx, args.playerKey);
  const room = await ctx.db.get("rooms", args.roomId);
  const seat = room?.seats.find((s) => s.player === player._id && !s.left);
  return room && seat ? { room, seat } : null;
}

async function requireMember(ctx: MutationCtx, args: { playerKey: string; roomId: Id<"rooms"> }) {
  const entry = await member(ctx, args);
  if (!entry) throw new ConvexError("You’re no longer in this room.");
  return entry;
}

export const create = mutation({
  args: credentials,
  returns: v.id("rooms"),
  handler: async (ctx, { playerKey }) => {
    const player = await checkPlayerSecret(ctx, playerKey);
    if (!(await limits.limit(ctx, "createRoom", { key: player._id })).ok)
      throw new ConvexError("Give Santa a minute, then try again.");
    const [slot] = await pile(ctx, "public");
    if (!slot) throw new ConvexError("The machine needs presents first.");
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = Array.from(
        { length: 5 },
        () => alphabet[Math.floor(Math.random() * alphabet.length)],
      ).join("");
      if (await find(ctx, code)) continue;
      const roomId = await ctx.db.insert("rooms", {
        code,
        host: 0,
        seats: [newSeat(player, 0)],
        status: "lobby",
        index: 0,
        schedule: [],
        activeAt: Date.now(),
      });
      await stock(ctx, roomId, slot.sample);
      await ctx.scheduler.runAfter(awayMs, internal.rooms.sweep, { roomId });
      return roomId;
    }
    throw new ConvexError("Try creating a room again.");
  },
});

export const join = mutation({
  args: { ...credentials, code: v.string() },
  returns: v.id("rooms"),
  handler: async (ctx, { playerKey, code }) => {
    const player = await checkPlayerSecret(ctx, playerKey);
    const room = await find(ctx, code.trim().toUpperCase());
    if (!room) throw new ConvexError("Room not found. Check the code.");
    let seats = room.seats;
    const existing = seats.find((s) => s.player === player._id && !s.left);
    if (existing) {
      existing.seen = Date.now();
      existing.away = false;
    } else {
      if (room.status !== "lobby") throw new ConvexError("That match has already started.");
      if (seats.length === 4) {
        const away = seats.find((s) => s.away);
        if (!away) throw new ConvexError("This room is full.");
        seats = seats.filter((s) => s !== away);
      }
      const free = [0, 1, 2, 3].find((i) => !seats.some((s) => s.seat === i))!;
      seats.push(newSeat(player, free));
      seats.sort((a, b) => a.seat - b.seat);
    }
    await ctx.db.patch("rooms", room._id, {
      seats,
      host: hostFor(seats, room.host),
      activeAt: Date.now(),
    });
    return room._id;
  },
});

export const live = query({
  args: roomArgs,
  returns: v.union(snapshot, v.null()),
  handler: async (ctx, args): Promise<Infer<typeof snapshot> | null> => {
    const entry = await member(ctx, args);
    if (!entry) return null;
    const { room, seat } = entry;
    const turn = room.turnId && (await ctx.db.get("turns", room.turnId));
    return {
      code: room.code,
      status: room.status,
      host: room.host,
      me: seat.seat,
      index: room.index,
      total: room.schedule.length,
      seats: room.seats.map(({ seat, nickname, ready, away, left, score }) => ({
        seat,
        nickname,
        ready,
        away,
        left,
        score,
      })),
      turn: turn
        ? {
            id: turn._id,
            startsAt: turn.startsAt,
            seed: turn.seed,
            order: turn.order!,
            filled: (await pile(ctx, room._id)).map((s) => !!s.prizeId),
            outcome: turn.roomResult?.status ?? null,
            tick: turn.roomResult?.tick ?? null,
            result: turn.revealed ? turn.roomResult! : null,
          }
        : null,
    };
  },
});

export const heartbeat = mutation({
  args: roomArgs,
  returns: v.number(),
  handler: async (ctx, args) => {
    const entry = await member(ctx, args);
    if (entry) {
      const { room, seat } = entry;
      seat.seen = Date.now();
      seat.away = false;
      await ctx.db.patch("rooms", room._id, {
        seats: room.seats,
        host: hostFor(room.seats, room.host),
      });
    }
    return Date.now();
  },
});

export const ready = mutation({
  args: { ...roomArgs, ready: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { room, seat } = await requireMember(ctx, args);
    if (room.status !== "lobby") throw new ConvexError("Match already started.");
    seat.ready = args.ready;
    seat.seen = Date.now();
    seat.away = false;
    await ctx.db.patch("rooms", room._id, { seats: room.seats, activeAt: Date.now() });
  },
});

async function advance(ctx: MutationCtx, room: Room, index: number) {
  // A disconnected pilot still gets their current drop. Skip future absent
  // pilots in the original rotation without changing anyone else's seat.
  while (index < room.schedule.length) {
    const pilot = room.seats.find((s) => s.seat === room.schedule[index])!;
    if (!pilot.left && Date.now() - pilot.seen < awayMs) {
      const order = [pilot, ...room.seats.filter((s) => s !== pilot)];
      const startsAt = Date.now() + COUNTDOWN_MS;
      const endsAt = startsAt + TURN_MS;
      const turnId = await ctx.db.insert("turns", {
        roomId: room._id,
        machine: room._id,
        pilot: pilot.player,
        members: order.map((s) => (s.left ? null : s.player)),
        order: order.map((s) => s.seat),
        startsAt,
        endsAt,
        status: "aiming",
        seed: Math.floor(Math.random() * 2 ** 32),
        generations: (await pile(ctx, room._id)).map((s) => s.generation),
      });
      await ctx.scheduler.runAt(endsAt, internal.roomInputs.timeout, { turnId });
      await ctx.db.patch("rooms", room._id, {
        status: "playing",
        schedule: room.schedule,
        seats: room.seats,
        turnId,
        index,
        activeAt: Date.now(),
      });
      return;
    }
    index++;
  }
  await ctx.db.patch("rooms", room._id, {
    status: "finished",
    turnId: undefined,
    activeAt: Date.now(),
  });
}

export const start = mutation({
  args: roomArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { room, seat } = await requireMember(ctx, args);
    if (seat.seat !== room.host || room.status !== "lobby")
      throw new ConvexError("Only the host can start.");
    room.seats = room.seats.filter((s) => !s.left && Date.now() - s.seen < awayMs);
    if (room.seats.length < 2 || room.seats.some((s) => !s.ready))
      throw new ConvexError("Everyone needs to be ready.");
    const lap = room.seats.map((s) => s.seat);
    room.schedule = lap.length === 2 ? [...lap, ...lap] : lap;
    await advance(ctx, room, 0);
  },
});

export const rematch = mutation({
  args: roomArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { room, seat } = await requireMember(ctx, args);
    if (seat.seat !== room.host || room.status !== "finished")
      throw new ConvexError("Wait for the host.");
    const seats = room.seats.filter((s) => !s.left).map((s) => ({ ...s, score: 0, ready: false }));
    await ctx.db.patch("rooms", room._id, {
      status: "lobby",
      schedule: [],
      seats,
      index: 0,
      activeAt: Date.now(),
    });
  },
});

export const next = internalMutation({
  args: { roomId: v.id("rooms"), turnId: v.id("turns") },
  returns: v.null(),
  handler: async (ctx, { roomId, turnId }) => {
    const room = await ctx.db.get("rooms", roomId);
    if (room?.turnId !== turnId || !(await ctx.db.get("turns", turnId))?.revealed) return;
    await advance(ctx, room, room.index + 1);
    await ctx.scheduler.runAfter(5000, internal.rooms.discard, { turnId });
  },
});

// Only the current turn is needed for reconnect. Reclaim completed logs in
// batches so even a room playing unlimited rematches has bounded storage.
export const discard = internalMutation({
  args: { turnId: v.id("turns") },
  returns: v.null(),
  handler: async (ctx, { turnId }) => {
    const rows = await ctx.db
      .query("inputs")
      .withIndex("by_turn_bucket", (q) => q.eq("turn", turnId))
      .take(250);
    await Promise.all(rows.map((row) => ctx.db.delete("inputs", row._id)));
    if (rows.length === 250) await ctx.scheduler.runAfter(0, internal.rooms.discard, { turnId });
    else {
      const turn = await ctx.db.get("turns", turnId);
      if (!turn?.roomId) return;
      await resetLimits(ctx, turn);
      await ctx.db.delete("turns", turnId);
    }
  },
});

async function close(ctx: MutationCtx, room: Room) {
  if (room.turnId) await ctx.scheduler.runAfter(0, internal.rooms.discard, { turnId: room.turnId });
  await Promise.all((await pile(ctx, room._id)).map((slot) => ctx.db.delete("slots", slot._id)));
  await ctx.db.delete("rooms", room._id);
}

export const leave = mutation({
  args: roomArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const entry = await member(ctx, args);
    if (!entry) return;
    const { room, seat } = entry;
    seat.left = true;
    seat.away = true;
    if (room.turnId) {
      const turn = await ctx.db.get("turns", room.turnId);
      if (turn?.members)
        await ctx.db.patch("turns", turn._id, {
          members: turn.members.map((id) => (id === seat.player ? null : id)),
        });
    }
    if (room.seats.every((s) => s.left)) return close(ctx, room);
    const seats = room.status === "lobby" ? room.seats.filter((s) => !s.left) : room.seats;
    await ctx.db.patch("rooms", room._id, {
      seats,
      host: hostFor(seats, room.host),
      activeAt: Date.now(),
    });
  },
});

export const sweep = internalMutation({
  args: { roomId: v.id("rooms") },
  returns: v.null(),
  handler: async (ctx, { roomId }) => {
    const room = await ctx.db.get("rooms", roomId);
    if (!room) return;
    const now = Date.now();
    const seats = room.seats.map((s) => ({ ...s, away: s.left || now - s.seen >= awayMs }));
    if (now - room.activeAt >= idleMs || seats.every((s) => s.left || now - s.seen >= 120_000))
      return close(ctx, room);
    const delay = Math.min(
      awayMs,
      ...seats.filter((s) => !s.away).map((s) => s.seen + awayMs - now),
    );
    await ctx.db.patch("rooms", roomId, { seats, host: hostFor(seats, room.host) });
    await ctx.scheduler.runAfter(delay, internal.rooms.sweep, { roomId });
  },
});
