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
export const card = { name: v.string(), cents: v.number(), shape, color: v.string() };
export const toy = v.object({ ...card, listingUrl: v.optional(v.string()) });
export const tier = v.union(v.literal(1), v.literal(2), v.literal(3));
export const review = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("rejected"),
  // Dropped by the hourly refresh after its price could no longer be confirmed.
  v.literal("retired"),
  v.literal("sample"),
);
export const product = {
  ...card,
  tier: v.union(tier, v.literal(4)),
  sourceUrl: v.union(v.string(), v.null()),
  // When the price was last confirmed, and when the refresh last tried to.
  checkedAt: v.number(),
  attemptedAt: v.optional(v.number()),
  failures: v.optional(v.number()),
  // The shop's own name for it. A reviewer may have given it a better one.
  sourceName: v.optional(v.string()),
  // Found by the hourly search rather than imported by hand.
  auto: v.optional(v.boolean()),
  status: review,
};

/** One player's day, counted towards the daily challenges. */
export const progress = v.object({
  cards: v.number(),
  cents: v.number(),
  rares: v.number(),
  upgrades: v.number(),
});

export const refreshResult = v.object({
  confirmed: v.number(),
  unconfirmed: v.number(),
  // The shop refused or timed out, which says nothing about the product.
  blocked: v.number(),
  // What became of this hour's search.
  discovery: v.string(),
  // Set when Firecrawl itself failed and the run stopped early.
  error: v.union(v.string(), v.null()),
});
export const prizeJob = {
  enabled: v.boolean(),
  // Off sends finds to review instead of straight into the machine.
  autoApprove: v.boolean(),
  runs: v.number(),
  day: v.string(),
  credits: v.number(),
  leaseUntil: v.number(),
  // Recent pages already tried, so no search pays for them twice.
  seen: v.array(v.string()),
  last: v.optional(v.object({ at: v.number(), ...refreshResult.fields })),
};

export const caught = v.object({
  status: v.literal("caught"),
  prize: toy,
  // The jackpot round plays for the same ball. Turns from before this have none.
  slot: v.optional(v.number()),
  offer: v.union(v.null(), v.object({ min: v.number(), max: v.number() })),
});
export const outcome = v.union(
  caught,
  v.object({
    status: v.union(v.literal("miss"), v.literal("slipped"), v.literal("snatched")),
    slipAt: v.optional(v.number()),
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
    pulse: v.optional(v.number()),
    word: v.union(...commands.map((word) => v.literal(word))),
  }),
);
