import { v } from "convex/values";
import { toy } from "./values";

export const seat = v.object({
  seat: v.number(),
  nickname: v.string(),
  ready: v.boolean(),
  away: v.boolean(),
  left: v.boolean(),
  score: v.number(),
});
export const status = v.union(v.literal("lobby"), v.literal("playing"), v.literal("finished"));
export const outcome = v.union(v.literal("caught"), v.literal("slipped"), v.literal("miss"));
// Only finished turns from before the race still hold one of these.
export const result = v.object({
  tick: v.number(),
  roll: v.optional(v.number()), // Legacy room results can expire normally.
  occupied: v.optional(v.array(v.boolean())),
  slipAt: v.optional(v.union(v.number(), v.null())),
  status: outcome,
  landingX: v.number(),
  landingZ: v.number(),
  speed: v.number(),
  offset: v.number(),
  grip: v.number(),
  slot: v.union(v.number(), v.null()),
  nearest: v.number(),
  trolleyX: v.number(),
  trolleyZ: v.number(),
  swingX: v.number(),
  swingZ: v.number(),
  prize: v.union(toy, v.null()),
  points: v.array(v.number()),
});

export const start = v.object({ tick: v.number(), x: v.number(), z: v.number() });
export const grab = v.object({
  tick: v.number(),
  outcome,
  // Somebody else was awarded this ball first.
  contested: v.boolean(),
  slot: v.union(v.number(), v.null()),
  slipAt: v.union(v.number(), v.null()),
  // The trolley when he dived.
  x: v.number(),
  z: v.number(),
});
const catches = v.array(v.object({ slot: v.number(), prize: toy }));
export const racer = v.object({
  seat: v.number(),
  // Null once they leave. Their balls still count.
  player: v.union(v.id("players"), v.null()),
  attempt: v.number(),
  start,
  last: v.union(grab, v.null()),
  // Private until the results.
  prizes: catches,
});
export const standing = v.object({
  seat: v.number(),
  balls: v.number(),
  cents: v.number(),
  rank: v.number(),
  winner: v.boolean(),
  prizes: catches,
});

export const snapshot = v.object({
  code: v.string(),
  status,
  host: v.number(),
  me: v.number(),
  seats: v.array(seat),
  pile: v.optional(v.number()),
  race: v.union(
    v.null(),
    v.object({
      id: v.id("races"),
      pile: v.optional(v.number()),
      startsAt: v.number(),
      endsAt: v.number(),
      finishesAt: v.number(),
      slots: v.array(v.object({ filled: v.boolean(), generation: v.number() })),
      players: v.array(v.object({ seat: v.number(), collected: v.array(v.number()) })),
      mine: v.object({ attempt: v.number(), start, last: v.union(grab, v.null()) }),
      results: v.union(v.array(standing), v.null()),
    }),
  ),
});
