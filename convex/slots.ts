import { slotTiers } from "../shared/machine";
import { v } from "convex/values";
import { type Tier, type Prize } from "../shared/contract";
import { samples } from "../shared/samples";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { checkPlayerSecret, credentials } from "./players";

export function pile(ctx: QueryCtx, machine: string) {
  return ctx.db
    .query("slots")
    .withIndex("by_machine_index", (q) => q.eq("machine", machine))
    .take(slotTiers.length);
}

export function pool(ctx: QueryCtx, sample: boolean, tier: Tier | 4, min = 1) {
  // Review caps each band at 64 approved products. Never sample pending imports.
  return ctx.db
    .query("prizes")
    .withIndex("by_status_tier_cents", (q) =>
      q
        .eq("status", sample ? "sample" : "approved")
        .eq("tier", tier)
        .gte("cents", min),
    )
    .take(64);
}

export function pick<T>(options: T[]) {
  return options[Math.floor(Math.random() * options.length)];
}

export function unwrap({ name, cents, shape, color, status, sourceUrl }: Doc<"prizes">): Prize {
  const linked = status === "approved" && sourceUrl?.startsWith("https://");
  return { name, cents, shape, color, ...(linked && { listingUrl: sourceUrl! }) };
}

export async function stock(ctx: MutationCtx, machine: string, sample: boolean) {
  const slots = await pile(ctx, machine);
  const pools = await Promise.all(([1, 2, 3] as const).map((tier) => pool(ctx, sample, tier)));
  if (pools.some((options) => !options.length)) throw new Error("Need stock in each of tiers 1–3");
  for (const [index, tier] of slotTiers.entries()) {
    const old = slots[index];
    const slot = {
      machine,
      index,
      tier,
      sample,
      restockAt: null,
      generation: (old?.generation ?? 0) + 1,
      prizeId: pick(pools[tier - 1])._id,
    };
    if (old) await ctx.db.replace("slots", old._id, slot);
    else await ctx.db.insert("slots", slot);
  }
}

/**
 * Deals fresh presents from the cached stock when a game starts. Nobody can see
 * inside a capsule, and the tier, stand and generation stay put, so anyone already
 * aiming at one still has a fair claim to it. Stands being refilled are left alone.
 */
export async function redraw(ctx: MutationCtx, machine: string) {
  const slots = await pile(ctx, machine);
  if (!slots.length) return;
  const { sample } = slots[0];
  const pools = await Promise.all(([1, 2, 3] as const).map((tier) => pool(ctx, sample, tier)));
  for (const slot of slots) {
    const next = pick(pools[slot.tier - 1]);
    if (next && slot.restockAt === null && next._id !== slot.prizeId)
      await ctx.db.patch("slots", slot._id, { prizeId: next._id });
  }
}

export const seedSamples = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const slots = await pile(ctx, "public");
    if (slots.length && !slots[0].sample) throw new Error("Real pile already published");
    if (slots.length === slotTiers.length && slots.every((s) => s.tier === slotTiers[s.index]))
      return;
    if (slots.length) return stock(ctx, "public", true);
    for (const [index, band] of samples.entries()) {
      for (const prize of band) {
        await ctx.db.insert("prizes", {
          ...prize,
          name: "Sample · " + prize.name,
          tier: (index + 1) as Tier | 4,
          status: "sample",
          checkedAt: Date.now(),
          sourceUrl: null,
        });
      }
    }
    await stock(ctx, "public", true);
  },
});

export const publish = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const slots = await pile(ctx, "public");
    // Once real products are out, publishing again must not snatch anyone's present.
    const out =
      slots.length === slotTiers.length &&
      slots.every((s) => !s.sample && s.tier === slotTiers[s.index]);
    await (out ? redraw(ctx, "public") : stock(ctx, "public", false));
  },
});

export async function take(ctx: MutationCtx, slot: Doc<"slots">) {
  const restockAt = Date.now() + 3000;
  // Advance when taken. Someone starting on the empty stand sees the new generation.
  const generation = slot.generation + 1;
  await ctx.db.patch("slots", slot._id, { prizeId: null, generation, restockAt });
  await ctx.scheduler.runAt(restockAt, internal.slots.refill, { id: slot._id, generation });
}

export const refill = internalMutation({
  args: { id: v.id("slots"), generation: v.number() },
  returns: v.null(),
  handler: async (ctx, { id, generation }) => {
    const slot = await ctx.db.get("slots", id);
    if (!slot || slot.generation !== generation || slot.prizeId) return;
    const next = pick(await pool(ctx, slot.sample, slot.tier));
    await ctx.db.patch("slots", id, { prizeId: next?._id ?? null, restockAt: null });
  },
});

export const live = query({
  args: credentials,
  returns: v.union(
    v.null(),
    v.object({
      sample: v.boolean(),
      filled: v.array(v.boolean()),
      active: v.number(),
      grabs: v.array(v.object({ nickname: v.string(), name: v.string() })),
    }),
  ),
  handler: async (ctx, { playerKey }) => {
    await checkPlayerSecret(ctx, playerKey);
    const slots = await pile(ctx, "public");
    if (!slots.length) return null;
    const { sample } = slots[0];
    const recent = await ctx.db
      .query("grabs")
      .withIndex("by_machine_sample", (q) => q.eq("machine", "public").eq("sample", sample))
      .order("desc")
      .take(4);
    return {
      sample,
      filled: slots.map((s) => !!s.prizeId),
      active: (await ctx.db.query("activity").unique())?.count ?? 0,
      grabs: recent.map(({ nickname, prize }) => ({ nickname, name: prize.name })),
    };
  },
});
