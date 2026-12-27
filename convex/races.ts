import { v, type Infer } from "convex/values";
import { slotTiers } from "../shared/machine";
import {
  nextStart,
  RACE_AHEAD_MS,
  RACE_CONTESTED_SLIP_AT,
  RACE_LATE_MS,
  rankRace,
  replayAttempt,
} from "../shared/race";
import { TICKS_PER_SECOND } from "../shared/contract";
import { evaluateAttempt } from "../shared/sim";
import { internalMutation, mutation, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { checkPlayerSecret, credentials } from "./players";
import type { grab as grabResult } from "./roomValues";
import { pile, take, unwrap } from "./slots";
import { input } from "./values";

// A tap on the final frame still has to cross the network. Replay only accepts pre-buzzer ticks.
const DELIVERY_MS = 250;

const response = v.union(
  v.literal("ok"),
  v.literal("closed"),
  v.literal("early"),
  v.literal("stale"),
  v.literal("sequence"),
  v.literal("invalid"),
  v.literal("role"),
);

type Attempt = ReturnType<typeof evaluateAttempt>;
type Settled = Pick<Infer<typeof grabResult>, "outcome" | "contested" | "slot" | "slipAt">;

/** Decides one landing against the pile as it is now, and takes the ball if he has it. */
async function claim(
  ctx: MutationCtx,
  { status, slot: index, slipAt }: Attempt,
  slots: Doc<"slots">[],
  seen: number[],
) {
  const miss: Settled = { outcome: "miss", contested: false, slot: null, slipAt: null };
  if (index === null) return { result: miss, prize: null };
  const slot = slots[index];
  const lost: Settled = {
    outcome: "slipped",
    contested: true,
    slot: index,
    slipAt: RACE_CONTESTED_SLIP_AT,
  };
  // Taking a ball moves its generation on. An old one means somebody was quicker.
  if (slot.generation !== seen[index]) return { result: lost, prize: null };
  if (!slot.prizeId) return { result: miss, prize: null };
  if (status !== "caught")
    return { result: { outcome: status, contested: false, slot: index, slipAt }, prize: null };
  const item = await ctx.db.get("prizes", slot.prizeId);
  await take(ctx, slot);
  // The hourly refresh withdrew this product while it sat in the pile.
  if (item?.status !== (slot.sample ? "sample" : "approved")) return { result: lost, prize: null };
  const result: Settled = { outcome: "caught", contested: false, slot: index, slipAt: null };
  return { result, prize: { slot: index, prize: unwrap(item) } };
}

/**
 * Settles one grab the moment it arrives. Mutations are serialised, so the first to commit gets the
 * ball. The browser sends what the player did, never what they won.
 */
export const grab = mutation({
  args: {
    ...credentials,
    raceId: v.id("races"),
    attempt: v.number(),
    log: v.array(input),
    generations: v.array(v.number()),
  },
  returns: response,
  handler: async (ctx, args): Promise<Infer<typeof response>> => {
    const caller = await checkPlayerSecret(ctx, args.playerKey);
    const race = await ctx.db.get("races", args.raceId);
    const now = Date.now();
    if (!race) return "closed";
    const me = race.players.find((p) => p.player === caller._id);
    if (!me) return "role";
    if (now >= race.endsAt + DELIVERY_MS || race.results) return "closed";
    if (now < race.startsAt) return "early";
    if (args.attempt !== me.attempt) return "sequence";
    if (args.generations.length !== slotTiers.length) return "invalid";
    const state = replayAttempt(me.start, args.log, race.pile);
    if (!state) return "invalid";
    const { tick } = args.log[args.log.length - 1];
    const age = now - race.startsAt - (tick * 1000) / TICKS_PER_SECOND;
    if (age < -RACE_AHEAD_MS) return "early";
    if (age > RACE_LATE_MS) return "stale";

    const slots = await pile(ctx, race.roomId);
    const landing = evaluateAttempt(
      state,
      slots.map((s) => !!s.prizeId),
    );
    const { result, prize } = await claim(ctx, landing, slots, args.generations);
    const last = { ...result, tick, x: state.trolleyX, z: state.trolleyZ };
    await ctx.db.patch("races", race._id, {
      players: race.players.map((p) =>
        p !== me
          ? p
          : {
              ...p,
              attempt: p.attempt + 1,
              start: nextStart(last, state),
              last,
              prizes: prize ? [...p.prizes, prize] : p.prizes,
            },
      ),
    });
    return "ok";
  },
});

export const finish = internalMutation({
  args: { raceId: v.id("races") },
  returns: v.null(),
  handler: async (ctx, { raceId }) => {
    const race = await ctx.db.get("races", raceId);
    if (!race || race.results) return;
    const room = await ctx.db.get("rooms", race.roomId);
    if (room?.raceId !== raceId) return;
    const results = rankRace(race.players);
    await ctx.db.patch("races", raceId, { results });
    await ctx.db.patch("rooms", room._id, {
      status: "finished",
      seats: room.seats.map((s) => ({
        ...s,
        score: results.find((r) => r.seat === s.seat)?.cents ?? 0,
      })),
      activeAt: Date.now(),
    });
  },
});
