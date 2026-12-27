import { v } from "convex/values";
import type { Prize } from "../shared/contract";
import {
  challengesFor,
  isDone,
  noProgress,
  POT,
  potAfter,
  RARE_CENTS,
  utcDay,
  type Progress,
} from "../shared/jackpot";
import type { Doc, Id } from "./_generated/dataModel";
import { query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { checkPlayerSecret, credentials } from "./players";
import { pile } from "./slots";
import { progress } from "./values";

// Samples and real products never share a pot, a history or a day's progress.
const potOf = (ctx: QueryCtx, sample: boolean) =>
  ctx.db
    .query("pots")
    .withIndex("by_sample", (q) => q.eq("sample", sample))
    .unique();

const dayOf = (ctx: QueryCtx, player: Id<"players">, sample: boolean, day: string) =>
  ctx.db
    .query("dailyProgress")
    .withIndex("by_player_sample_day", (q) =>
      q.eq("player", player).eq("sample", sample).eq("day", day),
    )
    .unique();

const bonusOf = (ctx: QueryCtx, player: Id<"players">, sample: boolean) =>
  ctx.db
    .query("jackpotBonuses")
    .withIndex("by_player_sample", (q) => q.eq("player", player).eq("sample", sample))
    .unique();

/** Counts a card towards today and returns how many challenges it finished. */
async function advance(ctx: MutationCtx, run: Doc<"runs">, reward: Prize, risked: boolean) {
  const day = utcDay(Date.now());
  const doc = await dayOf(ctx, run.player, run.sample, day);
  const before: Progress = doc?.progress ?? noProgress;
  const after: Progress = {
    cards: before.cards + 1,
    cents: before.cents + reward.cents,
    rares: before.rares + Number(reward.cents >= RARE_CENTS),
    upgrades: before.upgrades + Number(risked),
  };
  if (doc) await ctx.db.patch("dailyProgress", doc._id, { progress: after });
  else {
    const { player, sample } = run;
    await ctx.db.insert("dailyProgress", { player, sample, day, progress: after });
  }
  // Counts only ever rise, so each challenge crosses its goal once a day.
  return challengesFor(day).filter((c) => isDone(c, after) && !isDone(c, before)).length;
}

/**
 * Applies a settled solo turn to the jackpot, the rare cards and the day's challenges. Call it in
 * the mutation that settles, straight after `settle`, with the turn as it was before. `settle`
 * refuses a turn that is already done, so nothing here can be awarded twice.
 */
export async function record(ctx: MutationCtx, turn: Doc<"turns">, reward: Prize | null) {
  const risked = turn.riskSeed !== undefined;
  // Misses, slips and snatches change nothing. Leave the shared pot unread.
  if (!reward && !risked) return;
  const run = turn.runId && (await ctx.db.get("runs", turn.runId));
  if (!run) throw new Error("Expected a solo turn");
  const { sample, nickname } = run;

  let added = 0;
  let won = false;
  if (reward) {
    added = POT.challenge * (await advance(ctx, run, reward, risked));
    won = risked && reward.cents >= RARE_CENTS;
  } else if (turn.result?.status === "caught") {
    added = turn.result.prize.cents;
  }

  let paid: number | null = null;
  if (won || added) {
    const pot = await potOf(ctx, sample);
    const cents = pot?.cents ?? POT.start;
    if (won) paid = cents;
    // A challenge finished by the winning card goes into the next pot.
    const next = potAfter(won ? POT.start : cents, added);
    if (pot) await ctx.db.patch("pots", pot._id, { cents: next });
    else await ctx.db.insert("pots", { sample, cents: next });
  }
  if (paid !== null) {
    const bonus = await bonusOf(ctx, run.player, sample);
    if (bonus) await ctx.db.patch("jackpotBonuses", bonus._id, { cents: bonus.cents + paid });
    else await ctx.db.insert("jackpotBonuses", { player: run.player, sample, cents: paid });
  }
  if (reward && reward.cents >= RARE_CENTS) {
    await ctx.db.insert("rareWins", {
      sample,
      player: run.player,
      nickname,
      name: reward.name,
      cents: reward.cents,
      pot: paid,
    });
  }
}

export const state = query({
  args: { ...credentials, day: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      sample: v.boolean(),
      pot: v.number(),
      /** Every global jackpot this player has won, added up. */
      bonus: v.number(),
      progress,
      rares: v.array(
        v.object({
          nickname: v.string(),
          name: v.string(),
          cents: v.number(),
          // What the global jackpot paid on top, if this card won it.
          pot: v.union(v.number(), v.null()),
          mine: v.boolean(),
        }),
      ),
    }),
  ),
  handler: async (ctx, { playerKey, day }) => {
    const player = await checkPlayerSecret(ctx, playerKey);
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error("Expected UTC day");
    const [slot] = await pile(ctx, "public");
    if (!slot) return null;
    const { sample } = slot;
    const [pot, bonus, today, rares] = await Promise.all([
      potOf(ctx, sample),
      bonusOf(ctx, player._id, sample),
      dayOf(ctx, player._id, sample, day),
      ctx.db
        .query("rareWins")
        .withIndex("by_sample", (q) => q.eq("sample", sample))
        .order("desc")
        .take(8),
    ]);
    return {
      sample,
      pot: pot?.cents ?? POT.start,
      bonus: bonus?.cents ?? 0,
      progress: today?.progress ?? noProgress,
      rares: rares.map(({ nickname, name, cents, pot, player: winner }) => ({
        nickname,
        name,
        cents,
        pot,
        mine: winner === player._id,
      })),
    };
  },
});
