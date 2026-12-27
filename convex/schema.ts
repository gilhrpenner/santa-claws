import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import * as room from "./roomValues";
import { input, outcome, product, tier, toy } from "./values";

export default defineSchema({
  players: defineTable({
    nickname: v.string(),
    secretHash: v.string(),
    lastSeen: v.optional(v.number()),
  }).index("by_secretHash", ["secretHash"]),
  activity: defineTable({ count: v.number() }),

  prizes: defineTable(product)
    .index("by_status_tier_cents", ["status", "tier", "cents"])
    .index("by_sourceUrl", ["sourceUrl"]),
  slots: defineTable({
    machine: v.string(),
    index: v.number(),
    tier,
    sample: v.boolean(),
    prizeId: v.union(v.id("prizes"), v.null()),
    generation: v.number(),
    restockAt: v.union(v.number(), v.null()),
  }).index("by_machine_index", ["machine", "index"]),

  runs: defineTable({
    player: v.id("players"),
    nickname: v.string(),
    sample: v.boolean(),
    canes: v.number(),
    haul: v.number(),
    prizes: v.array(toy),
    status: v.union(v.literal("playing"), v.literal("done")),
    turnId: v.optional(v.id("turns")),
    day: v.optional(v.string()),
  })
    .index("by_player_sample_status", ["player", "sample", "status"])
    .index("by_sample_status_haul", ["sample", "status", "haul"])
    .index("by_sample_status_day_haul", ["sample", "status", "day", "haul"]),
  rooms: defineTable({
    code: v.string(),
    status: room.status,
    host: v.number(),
    // At most four seats. Positions stay fixed throughout a match.
    seats: v.array(
      v.object({
        ...room.seat.fields,
        player: v.id("players"),
        seen: v.number(),
      }),
    ),
    schedule: v.array(v.number()),
    index: v.number(),
    turnId: v.optional(v.id("turns")),
    activeAt: v.number(),
  }).index("by_code", ["code"]),
  inputs: defineTable({
    turn: v.id("turns"),
    bucket: v.number(),
    value: input,
  })
    .index("by_turn_bucket", ["turn", "bucket"])
    .index("by_turn_player_seq", ["turn", "value.player", "value.seq"]),
  turns: defineTable({
    roomId: v.optional(v.id("rooms")),
    order: v.optional(v.array(v.number())),
    members: v.optional(v.array(v.union(v.id("players"), v.null()))),
    roomResult: v.optional(room.result),
    revealed: v.optional(v.boolean()),
    machine: v.string(),
    pilot: v.id("players"),
    runId: v.optional(v.id("runs")),
    seed: v.number(),
    startsAt: v.number(),
    endsAt: v.number(),
    status: v.union(
      v.literal("aiming"),
      v.literal("deciding"),
      v.literal("risking"),
      v.literal("done"),
    ),
    generations: v.array(v.number()),
    result: v.optional(outcome),
    // Private escrow. Only a successful second catch reveals this toy.
    upgrade: v.optional(toy),
    riskSeed: v.optional(v.number()),
    reward: v.optional(v.union(toy, v.null())),
  }).index("by_machine", ["machine"]),
  grabs: defineTable({
    machine: v.string(),
    sample: v.boolean(),
    nickname: v.string(),
    prize: toy,
  }).index("by_machine_sample", ["machine", "sample"]),
});
