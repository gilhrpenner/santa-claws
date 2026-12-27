import { RateLimiter } from "@convex-dev/rate-limiter";
import { v, type Infer } from "convex/values";
import { TICKS_PER_SECOND as HZ, type Input } from "../shared/contract";
import {
  award,
  BUCKET_TICKS,
  BUCKETS,
  DISPLAY_MS,
  FLIGHT_MS,
  pack,
  resolveRoom,
  roomRound,
} from "../shared/room";
import { initialState, runToTick } from "../shared/sim";
import { components, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { checkPlayerSecret, credentials } from "./players";
import { event } from "./roomValues";
import { pile, take, unwrap } from "./slots";

const limits = new RateLimiter(components.rateLimiter, {
  roomHold: { kind: "token bucket", rate: 6, period: 1000, capacity: 10 },
  roomWord: { kind: "token bucket", rate: 8, period: 1000, capacity: 12 },
});
export async function resetLimits(ctx: MutationCtx, turn: Doc<"turns">) {
  for (let player = 0; player < turn.order!.length; player++) {
    const key = turn._id + ":" + player;
    await limits.reset(ctx, "roomHold", { key });
    await limits.reset(ctx, "roomWord", { key });
  }
}

// In 15s, at most 100 holds, 132 words and one end per distinct hold.
const perPlayer = 332;
const turnArgs = { turnId: v.id("turns") };
const response = v.union(
  v.literal("ok"),
  v.literal("closed"),
  v.literal("early"),
  v.literal("stale"),
  v.literal("sequence"),
  v.literal("level"),
  v.literal("yell"),
  v.literal("role"),
  v.literal("hold limit"),
  v.literal("word limit"),
);

export const bucket = query({
  args: { ...credentials, ...turnArgs, bucket: v.number() },
  returns: v.array(v.array(v.number())),
  handler: async (ctx, { playerKey, turnId, bucket }) => {
    const player = await checkPlayerSecret(ctx, playerKey);
    const turn = await ctx.db.get("turns", turnId);
    if (
      !turn?.members?.includes(player._id) ||
      !Number.isInteger(bucket) ||
      bucket < 0 ||
      bucket >= BUCKETS
    )
      return [];
    const rows = await ctx.db
      .query("inputs")
      .withIndex("by_turn_bucket", (q) => q.eq("turn", turnId).eq("bucket", bucket))
      .take(4 * perPlayer);
    return rows.map((row) => pack(row.value));
  },
});

async function settle(ctx: MutationCtx, turn: Doc<"turns">) {
  const rows = await ctx.db
    .query("inputs")
    .withIndex("by_turn_bucket", (q) => q.eq("turn", turn._id))
    .take(4 * perPlayer);
  const resolution = resolveRoom(
    turn.seed,
    turn.order!.length,
    rows.map((r) => r.value),
    Math.random(),
  );
  const index = resolution.slot;
  let prize = null;
  if (index !== null && resolution.status === "caught") {
    const slot = (await pile(ctx, turn.machine))[index];
    if (slot?.prizeId && slot.generation === turn.generations[index]) {
      const item = await ctx.db.get("prizes", slot.prizeId);
      if (item?.status === (slot.sample ? "sample" : "approved")) {
        prize = unwrap(item);
        await take(ctx, slot);
      }
    }
  }
  // The roll, prize and awards stay private throughout the flight.
  const roomResult = award(resolution, prize);
  await ctx.db.patch("turns", turn._id, { status: "done", roomResult });
  await ctx.scheduler.runAfter(FLIGHT_MS + DISPLAY_MS, internal.roomInputs.reveal, {
    turnId: turn._id,
  });
}

export const timeout = internalMutation({
  args: turnArgs,
  returns: v.null(),
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get("turns", turnId);
    if (!turn?.roomId || turn.status !== "aiming" || Date.now() < turn.endsAt) return;
    if ((await ctx.db.get("rooms", turn.roomId))?.turnId === turnId) await settle(ctx, turn);
  },
});

export const reveal = internalMutation({
  args: turnArgs,
  returns: v.null(),
  handler: async (ctx, { turnId }) => {
    const turn = await ctx.db.get("turns", turnId);
    if (!turn?.roomId || !turn.roomResult || turn.revealed) return;
    const room = await ctx.db.get("rooms", turn.roomId);
    if (room?.turnId !== turnId) return;
    const seats = room.seats.map((s) => ({
      ...s,
      score: s.score + turn.roomResult!.points[turn.order!.indexOf(s.seat)],
    }));
    await ctx.db.patch("rooms", room._id, { seats });
    await ctx.db.patch("turns", turnId, { revealed: true });
    await ctx.scheduler.runAfter(2000, internal.rooms.next, { roomId: room._id, turnId });
  },
});

// Only this player's history matters for breath, expiry, late words and
// follow-up grabs. Use the simulation itself so the windows cannot drift.
function validWord(history: Input[], input: Input & { kind: "word" }) {
  const start = initialState(roomRound(0, 2));
  start.limit++; // distinguish a grab on the final tick from automatic expiry
  const log = history.map((i) => ({ ...i, player: 0 }));
  const prior = runToTick(start, input.tick, log);
  const after = runToTick(prior, input.tick + 1, [...log, { ...input, player: 0 }]);
  if (input.word === "grab") return after.grabbed;
  const before = runToTick(prior, input.tick + 1, log);
  return after.players[0].kicks.length > before.players[0].kicks.length;
}

export const push = mutation({
  args: {
    ...credentials,
    ...turnArgs,
    seq: v.number(),
    at: v.number(),
    event,
    control: v.union(v.literal("voice"), v.literal("keys")),
  },
  returns: response,
  handler: async (ctx, args): Promise<Infer<typeof response>> => {
    const { turnId, at, seq, control, event } = args;
    const caller = await checkPlayerSecret(ctx, args.playerKey);
    const turn = await ctx.db.get("turns", turnId);
    const now = Date.now();
    if (!turn?.roomId || turn.status !== "aiming" || now >= turn.endsAt) return "closed";
    const player = turn.members!.indexOf(caller._id);
    if (player < 0) return "role";
    const key = turnId + ":" + player;
    if (event.kind === "word" && event.word === "grab" && player !== 0) return "role";
    if (now < turn.startsAt) return "early";
    if (event.kind !== "end" && !(Math.abs(now - at) <= 1000)) return "stale";
    if (event.kind === "hold" && !(event.level >= 0 && event.level <= 1)) return "level";
    if (!Number.isSafeInteger(event.yell) || event.yell < 0) return "yell";
    const tick = Math.floor(((now - turn.startsAt) * HZ) / 1000);
    const input: Input = { ...event, player, tick, seq, control };
    const rows = await ctx.db
      .query("inputs")
      .withIndex("by_turn_player_seq", (q) => q.eq("turn", turnId).eq("value.player", player))
      .take(perPlayer);
    const history = rows.map((r) => r.value);
    if (!Number.isSafeInteger(seq) || seq <= (history.at(-1)?.seq ?? -1)) return "sequence";
    const same = history.filter((i) => i.yell === event.yell);
    const ended = same.some((i) => i.kind === "end");
    if (same.length && same[0].control !== control) return "yell";
    if (input.kind === "hold") {
      if (ended || history.some((i) => i.yell > event.yell)) return "yell";
      if (!(await limits.limit(ctx, "roomHold", { key })).ok) return "hold limit";
    } else if (input.kind === "word") {
      if (!same.length || !validWord(history, input)) return "yell";
      if (!(await limits.limit(ctx, "roomWord", { key })).ok) return "word limit";
    } else if (!same.length || ended) return "yell";
    await ctx.db.insert("inputs", {
      turn: turnId,
      bucket: Math.floor(tick / BUCKET_TICKS),
      value: input,
    });
    if (input.kind === "word" && input.word === "grab") await settle(ctx, turn);
    return "ok";
  },
});
