import { v } from "convex/values";
import { commands } from "../shared/machine";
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
export const result = v.object({
  tick: v.number(),
  roll: v.number(),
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

export const event = v.union(
  v.object({ kind: v.literal("hold"), yell: v.number(), level: v.number() }),
  v.object({ kind: v.literal("end"), yell: v.number() }),
  v.object({
    kind: v.literal("word"),
    yell: v.number(),
    word: v.union(...commands.map((w) => v.literal(w))),
  }),
);

export const snapshot = v.object({
  code: v.string(),
  status,
  host: v.number(),
  me: v.number(),
  seats: v.array(seat),
  index: v.number(),
  total: v.number(),
  turn: v.union(
    v.null(),
    v.object({
      id: v.id("turns"),
      seed: v.number(),
      startsAt: v.number(),
      order: v.array(v.number()),
      filled: v.array(v.boolean()),
      outcome: v.union(outcome, v.null()),
      tick: v.union(v.number(), v.null()),
      result: v.union(result, v.null()),
    }),
  ),
});
