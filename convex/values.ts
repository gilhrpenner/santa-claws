import { commands } from "../shared/machine";
import { v } from "convex/values";

export const shape = v.union(
  v.literal("mug"),
  v.literal("hat"),
  v.literal("gadget"),
  v.literal("plush"),
  v.literal("bottle"),
  v.literal("shoe"),
  v.literal("tool"),
  v.literal("food"),
  v.literal("vehicle"),
  v.literal("box"),
);
export const toy = v.object({
  name: v.string(),
  cents: v.number(),
  shape,
  color: v.string(),
});
export const tier = v.union(v.literal(1), v.literal(2), v.literal(3));
export const review = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("rejected"),
  v.literal("sample"),
);
export const product = {
  ...toy.fields,
  tier: v.union(tier, v.literal(4)),
  sourceUrl: v.union(v.string(), v.null()),
  checkedAt: v.number(),
  status: review,
};

export const caught = v.object({
  status: v.literal("caught"),
  prize: toy,
  offer: v.union(v.null(), v.object({ min: v.number(), max: v.number() })),
});
export const outcome = v.union(
  caught,
  v.object({
    status: v.union(v.literal("miss"), v.literal("slipped"), v.literal("snatched")),
  }),
);

const common = {
  tick: v.number(),
  player: v.number(),
  seq: v.number(),
  yell: v.number(),
  control: v.union(v.literal("voice"), v.literal("keys")),
};
export const input = v.union(
  v.object({ ...common, kind: v.literal("hold"), level: v.number() }),
  v.object({ ...common, kind: v.literal("end") }),
  v.object({
    ...common,
    kind: v.literal("word"),
    word: v.union(...commands.map((word) => v.literal(word))),
  }),
);
