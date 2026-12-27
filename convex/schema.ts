import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import * as room from "./roomValues";
import { input, outcome, prizeJob, product, progress, tier, toy } from "./values";

export default defineSchema({
  players: defineTable({
    nickname: v.string(),
    secretHash: v.string(),
    lastSeen: v.optional(v.number()),
  }).index("by_secretHash", ["secretHash"]),
  activity: defineTable({ count: v.number() }),

  prizes: defineTable(product)
    .index("by_status_tier_cents", ["status", "tier", "cents"])
    .index("by_status_attemptedAt", ["status", "attemptedAt"])
    .index("by_sourceUrl", ["sourceUrl"]),
  // One row: the switch, spending and memory of the hourly prize refresh.
  prizeJob: defineTable(prizeJob),
  slots: defineTable({
    machine: v.string(),
    index: v.number(),
    tier,
    sample: v.boolean(),
    prizeId: v.union(v.id("prizes"), v.null()),
    generation: v.number(),
    restockAt: v.union(v.number(), v.null()),
  })
    .index("by_machine_index", ["machine", "index"])
    .index("by_prizeId", ["prizeId"]),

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
  // Top Hauls. Only a signed-in player who agreed to show their name adds a row.
  hauls: defineTable({
    run: v.id("runs"),
    // Private. The verified WorkOS account, never returned to a browser.
    account: v.string(),
    name: v.string(),
    sample: v.boolean(),
    haul: v.number(),
    day: v.string(),
  })
    .index("by_run", ["run"])
    .index("by_sample_haul", ["sample", "haul"])
    .index("by_sample_day_haul", ["sample", "day", "haul"]),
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
    raceId: v.optional(v.id("races")),
    // Rooms opened before the race still have these.
    schedule: v.optional(v.array(v.number())),
    index: v.optional(v.number()),
    turnId: v.optional(v.id("turns")),
    // Which filling the machine has. Every player sees and plays the same one.
    pile: v.optional(v.number()),
    activeAt: v.number(),
  }).index("by_code", ["code"]),
  // One 30 second race. Bounded: four players and about fifteen grabs each.
  races: defineTable({
    roomId: v.id("rooms"),
    pile: v.optional(v.number()),
    startsAt: v.number(),
    endsAt: v.number(),
    finishesAt: v.number(),
    players: v.array(room.racer),
    results: v.optional(v.array(room.standing)),
  }),
  // Unused since the race. Kept so rows from older rooms stay valid.
  inputs: defineTable({
    turn: v.id("turns"),
    bucket: v.number(),
    value: input,
  })
    .index("by_turn_bucket", ["turn", "bucket"])
    .index("by_turn_player_seq", ["turn", "value.player", "value.seq"]),
  turns: defineTable({
    // The room fields are unused since the race. Older rows still have them.
    roomId: v.optional(v.id("rooms")),
    order: v.optional(v.array(v.number())),
    members: v.optional(v.array(v.union(v.id("players"), v.null()))),
    roomResult: v.optional(room.result),
    revealed: v.optional(v.boolean()),
    machine: v.string(),
    pilot: v.id("players"),
    runId: v.optional(v.id("runs")),
    seed: v.number(),
    // Turns without one were played on the original filling.
    pile: v.optional(v.number()),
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

  // The global jackpot, one each for samples and real products.
  pots: defineTable({ sample: v.boolean(), cents: v.number() }).index("by_sample", ["sample"]),
  // Cards worth $500 or more, written once the card is safely in a haul.
  rareWins: defineTable({
    sample: v.boolean(),
    player: v.id("players"),
    nickname: v.string(),
    name: v.string(),
    cents: v.number(),
    pot: v.union(v.number(), v.null()),
  }).index("by_sample", ["sample"]),
  // Global jackpots a player has won. Kept apart from hauls, which count cards only.
  jackpotBonuses: defineTable({
    player: v.id("players"),
    sample: v.boolean(),
    cents: v.number(),
  }).index("by_player_sample", ["player", "sample"]),
  dailyProgress: defineTable({
    player: v.id("players"),
    sample: v.boolean(),
    day: v.string(),
    progress,
  }).index("by_player_sample_day", ["player", "sample", "day"]),
});
