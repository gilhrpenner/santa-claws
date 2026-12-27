import { v } from "convex/values";
import type { Prize } from "../shared/contract";
import type { Doc } from "./_generated/dataModel";
import { query, type MutationCtx } from "./_generated/server";
import { checkPlayerSecret, credentials } from "./players";
import { pile } from "./slots";

export async function playing(ctx: MutationCtx, player: Doc<"players">, sample: boolean) {
  const run = await ctx.db
    .query("runs")
    .withIndex("by_player_sample_status", (q) =>
      q.eq("player", player._id).eq("sample", sample).eq("status", "playing"),
    )
    .unique();
  if (run) return run;
  const id = await ctx.db.insert("runs", {
    player: player._id,
    nickname: player.nickname,
    sample,
    status: "playing",
    canes: 10,
    haul: 0,
    prizes: [],
  });
  return (await ctx.db.get("runs", id))!;
}

export async function settle(
  ctx: MutationCtx,
  turn: Doc<"turns">,
  reward: Prize | null,
  refund = false,
) {
  const run = turn.runId && (await ctx.db.get("runs", turn.runId));
  if (!run || run.turnId !== turn._id || turn.status === "done") throw new Error("Inactive turn");
  const canes = run.canes + Number(refund);
  await ctx.db.patch("turns", turn._id, { status: "done", reward });
  await ctx.db.patch("runs", run._id, {
    turnId: undefined,
    canes,
    ...(reward && { haul: run.haul + reward.cents, prizes: [...run.prizes, reward] }),
    ...(canes === 0 && { status: "done" as const, day: new Date().toISOString().slice(0, 10) }),
  });
}

const scores = v.array(v.object({ nickname: v.string(), haul: v.number() }));
export const board = query({
  args: { ...credentials, day: v.string() },
  returns: v.object({ today: scores, allTime: scores }),
  handler: async (ctx, { playerKey, day }) => {
    await checkPlayerSecret(ctx, playerKey);
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error("Expected UTC day");
    const [slot] = await pile(ctx, "public");
    if (!slot) return { today: [], allTime: [] };
    const { sample } = slot;
    const [today, allTime] = await Promise.all([
      ctx.db
        .query("runs")
        .withIndex("by_sample_status_day_haul", (q) =>
          q.eq("sample", sample).eq("status", "done").eq("day", day),
        )
        .order("desc")
        .take(5),
      ctx.db
        .query("runs")
        .withIndex("by_sample_status_haul", (q) => q.eq("sample", sample).eq("status", "done"))
        .order("desc")
        .take(5),
    ]);
    const score = ({ nickname, haul }: Doc<"runs">) => ({ nickname, haul });
    return { today: today.map(score), allTime: allTime.map(score) };
  },
});
