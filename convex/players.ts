import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx, type QueryCtx } from "./_generated/server";

export const credentials = { playerKey: v.string() };

async function hash(key: string) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("Invalid player");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
}

function findPlayer(ctx: QueryCtx, secretHash: string) {
  return ctx.db
    .query("players")
    .withIndex("by_secretHash", (q) => q.eq("secretHash", secretHash))
    .unique();
}

// The secret alone identifies the player. Never accept an identity supplied alongside it.
export async function checkPlayerSecret(ctx: QueryCtx, playerKey: string) {
  const player = await findPlayer(ctx, await hash(playerKey));
  if (!player) throw new Error("Invalid player");
  return player;
}

const recent = 120_000;
async function count(ctx: MutationCtx, delta: number) {
  const activity = await ctx.db.query("activity").unique();
  if (activity) await ctx.db.patch("activity", activity._id, { count: activity.count + delta });
  else await ctx.db.insert("activity", { count: delta });
}

export async function touch(ctx: MutationCtx, player: Doc<"players">) {
  if (player.lastSeen === undefined) {
    await count(ctx, 1);
    await ctx.scheduler.runAfter(recent, internal.players.expire, { id: player._id });
  }
  await ctx.db.patch("players", player._id, { lastSeen: Date.now() });
}

export const expire = internalMutation({
  args: { id: v.id("players") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const player = await ctx.db.get("players", id);
    if (player?.lastSeen === undefined) return;
    const until = player.lastSeen + recent;
    if (until > Date.now()) {
      await ctx.scheduler.runAt(until, internal.players.expire, { id });
    } else {
      await ctx.db.patch("players", id, { lastSeen: undefined });
      await count(ctx, -1);
    }
  },
});

export const join = mutation({
  args: credentials,
  returns: v.string(),
  handler: async (ctx, { playerKey }) => {
    const secretHash = await hash(playerKey);
    let player = await findPlayer(ctx, secretHash);
    if (!player) {
      const pick = (words: string[]) => words[Math.floor(Math.random() * words.length)];
      const nickname =
        pick(["Jolly", "Frosty", "Toasty", "Merry", "Snowy", "Sparkly", "Cozy", "Icy"]) +
        " " +
        pick(["Elf", "Moose", "Robin", "Puffin", "Yeti", "Sprout", "Fox", "Penguin"]) +
        " " +
        (10 + Math.floor(Math.random() * 90));
      const id = await ctx.db.insert("players", { secretHash, nickname });
      player = (await ctx.db.get("players", id))!;
    }
    await touch(ctx, player);
    return player.nickname;
  },
});
